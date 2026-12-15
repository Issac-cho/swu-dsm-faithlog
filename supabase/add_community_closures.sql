-- Apply after all existing feature migrations. Does not schedule a closure or delete existing data.
BEGIN;
CREATE TABLE public.community_closure_runtime(id boolean PRIMARY KEY DEFAULT true CHECK(id), ready boolean NOT NULL DEFAULT false);
INSERT INTO public.community_closure_runtime VALUES(true,false);
CREATE TABLE public.community_closures(
 community_id uuid PRIMARY KEY, request_id uuid NOT NULL UNIQUE,
 state text NOT NULL CHECK(state IN ('scheduled','deleting','failed','deleted','cancelled')),
 requested_by uuid, requested_at timestamptz NOT NULL, due_at timestamptz NOT NULL,
 finished_at timestamptz, resumed_at timestamptz, attempts integer NOT NULL DEFAULT 0,
 retry_at timestamptz, error_reference uuid,
 CHECK(due_at=requested_at+interval '168 hours')
);
CREATE TABLE public.community_closure_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, community_id uuid NOT NULL, request_id uuid NOT NULL,
 actor_id uuid, action text NOT NULL CHECK(action IN ('scheduled','cancelled','deleted','failed','retry')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), reference uuid
);
-- Transaction-local permits cannot be forged through request settings or nested RPCs.
CREATE TABLE public.community_closure_permits(tx bigint PRIMARY KEY);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['community_closure_runtime','community_closures','community_closure_events','community_closure_permits'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
 END LOOP;
END $$;

CREATE FUNCTION public.closure_worker_ready() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE enabled boolean:=false;
BEGIN
 IF NOT (SELECT ready FROM public.community_closure_runtime WHERE id) OR to_regclass('cron.job') IS NULL THEN RETURN false; END IF;
 EXECUTE 'SELECT EXISTS(SELECT 1 FROM cron.job WHERE jobname=''faithlog-community-closures'' AND active AND schedule=''*/5 * * * *'' AND command=''SELECT public.process_community_closures();'')' INTO enabled;
 RETURN enabled;
END $$;

CREATE FUNCTION public.closure_readable(p_community uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.community_closures WHERE community_id=p_community
  AND state NOT IN ('cancelled','deleted') AND due_at<=clock_timestamp())
 AND NOT EXISTS(SELECT 1 FROM public.community_closures WHERE community_id=p_community AND state='deleted');
$$;
CREATE FUNCTION public.closure_writable(p_community uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.community_closures WHERE community_id=p_community AND state<>'cancelled');
$$;

-- Discover community scope through actual single-column foreign keys, including indirect children.
-- Global profiles/accounts are deliberately not traversed.
CREATE FUNCTION public.closure_scope(p_table regclass,p_row jsonb,p_depth integer DEFAULT 0) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f record; parent jsonb; found uuid[]:='{}'; part uuid[];
BEGIN
 IF p_row IS NULL OR p_depth>12 THEN RETURN found; END IF;
 IF p_table='public.communities'::regclass THEN RETURN ARRAY[(p_row->>'id')::uuid]; END IF;
 IF p_row ? 'community_id' AND nullif(p_row->>'community_id','') IS NOT NULL THEN
  found:=ARRAY[(p_row->>'community_id')::uuid];
 END IF;
 FOR f IN SELECT k.confrelid target,a.attname child,b.attname parent
  FROM pg_catalog.pg_constraint k
  JOIN pg_catalog.pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
  JOIN pg_catalog.pg_attribute b ON b.attrelid=k.confrelid AND b.attnum=k.confkey[1]
  JOIN pg_catalog.pg_class c ON c.oid=k.confrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE k.contype='f' AND k.conrelid=p_table AND array_length(k.conkey,1)=1
   AND n.nspname='public' AND c.relname NOT IN ('profiles','system_operators')
 LOOP
  IF p_row->>f.child IS NULL THEN CONTINUE; END IF;
  EXECUTE format('SELECT to_jsonb(p) FROM %s p WHERE p.%I::text=$1',f.target::regclass,f.parent)
   INTO parent USING p_row->>f.child;
  part:=public.closure_scope(f.target,parent,p_depth+1); found:=found||part;
 END LOOP;
 RETURN ARRAY(SELECT DISTINCT x FROM unnest(found) x);
END $$;
CREATE FUNCTION public.closure_row_readable(p_table regclass,p_row jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.community_closures WHERE state<>'cancelled' AND due_at<=clock_timestamp()) THEN RETURN true; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM unnest(public.closure_scope(p_table,p_row)) c WHERE NOT public.closure_readable(c));
END;
$$;

CREATE FUNCTION public.guard_community_closure() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_data jsonb; scopes uuid[]; c uuid; actor uuid:=auth.uid();
BEGIN
 -- The exclusive transition drains existing writers, then every new row reads committed state.
 PERFORM pg_catalog.pg_advisory_xact_lock_shared(782160432);
 IF EXISTS(SELECT 1 FROM public.community_closure_permits WHERE tx=txid_current()) THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='DELETE' THEN row_data:=to_jsonb(OLD); ELSE row_data:=to_jsonb(NEW); END IF;
 IF TG_TABLE_NAME='communities' AND TG_OP='DELETE' THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='공동체는 폐쇄 예약을 통해서만 삭제할 수 있습니다.';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.community_closures WHERE state<>'cancelled') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 scopes:=public.closure_scope(TG_RELID,row_data);
 IF TG_OP='UPDATE' THEN scopes:=scopes||public.closure_scope(TG_RELID,to_jsonb(OLD)); END IF;
 FOREACH c IN ARRAY scopes LOOP
  IF public.closure_writable(c) THEN CONTINUE; END IF;
  -- Existing account-deletion cascades and membership leave cleanup must remain possible.
  IF TG_OP='DELETE' AND row_data->>'user_id' IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=(row_data->>'user_id')::uuid) THEN CONTINUE; END IF;
  IF pg_trigger_depth()>1 AND TG_OP='UPDATE' AND row_data->>'user_id' IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=(row_data->>'user_id')::uuid)
   AND (to_jsonb(NEW)-ARRAY['deleted_at','is_active','updated_at'])=(to_jsonb(OLD)-ARRAY['deleted_at','is_active','updated_at']) THEN CONTINUE; END IF;
  IF pg_trigger_depth()>1 AND TG_OP='DELETE' AND TG_TABLE_NAME='shepherd_relationships' AND (
   NOT EXISTS(SELECT 1 FROM auth.users WHERE id=(row_data->>'shepherd_id')::uuid)
   OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=(row_data->>'sheep_id')::uuid)) THEN CONTINUE; END IF;
  IF TG_TABLE_NAME='community_memberships' AND TG_OP='DELETE' AND (row_data->>'user_id')::uuid=actor THEN CONTINUE; END IF;
  IF TG_TABLE_NAME IN ('checklist_items','talent_transactions','weekly_reflections','shepherd_relationships')
   AND pg_trigger_depth()>1 AND actor IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=c AND user_id=actor)
   AND ((row_data->>'user_id')::uuid=actor OR (row_data->>'shepherd_id')::uuid=actor OR (row_data->>'sheep_id')::uuid=actor)
   AND (TG_OP='DELETE' OR (TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['deleted_at','is_active','updated_at'])=(to_jsonb(OLD)-ARRAY['deleted_at','is_active','updated_at'])))
   THEN CONTINUE; END IF;
  -- Queue bookkeeping is safe, but no new community notifications may be generated.
  IF TG_TABLE_NAME='notification_items' AND TG_OP='DELETE' AND actor IS NULL THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME IN ('notification_items','notification_schedules') AND TG_OP='UPDATE' AND actor IS NULL
   AND (to_jsonb(NEW)-ARRAY['state','next_run_at','updated_at','published_at','cursor'])=(to_jsonb(OLD)-ARRAY['state','next_run_at','updated_at','published_at','cursor']) THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME IN ('notification_deliveries','notification_rounds','engagement_events','engagement_recipients','rank_alarm_state','rank_alarm_pending','notification_item_events') THEN
   IF TG_OP='INSERT' THEN RETURN NULL; END IF;
   IF TG_OP='DELETE' OR TG_TABLE_NAME='notification_deliveries' THEN CONTINUE; END IF;
   RETURN NULL;
  END IF;
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='공동체 폐쇄 절차가 진행 중이므로 변경할 수 없습니다.';
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE FUNCTION public.guard_community_closure_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 RAISE EXCEPTION '공동체 데이터의 전체 초기화는 지원하지 않습니다. 폐쇄 예약을 이용해주세요.';
END $$;

-- Re-run after adding new feature tables. Parent graph + direct community_id captures non-FK scopes too.
CREATE FUNCTION public.install_community_closure_guards() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t record; expr text;
BEGIN
 FOR t IN WITH RECURSIVE scoped(oid) AS (
  SELECT 'public.communities'::regclass::oid UNION
  SELECT k.conrelid FROM pg_catalog.pg_constraint k JOIN scoped s ON s.oid=k.confrelid WHERE k.contype='f'
 ) SELECT DISTINCT c.oid,c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND c.relname NOT LIKE 'community_closure%'
 AND (c.oid IN (SELECT oid FROM scoped) OR EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attname='community_id' AND NOT a.attisdropped))
 LOOP
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=t.oid AND k.contype='f' AND array_length(k.conkey,1)>1) THEN
   RAISE EXCEPTION 'Composite community dependency requires reviewed scope handling: %',t.relname;
  END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS community_closure_guard ON public.%I',t.relname);
  EXECUTE format('CREATE TRIGGER community_closure_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_community_closure()',t.relname);
  EXECUTE format('DROP TRIGGER IF EXISTS community_closure_truncate_guard ON public.%I',t.relname);
  EXECUTE format('CREATE TRIGGER community_closure_truncate_guard BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.guard_community_closure_truncate()',t.relname);
  expr:=format('public.closure_row_readable(%L::regclass,to_jsonb(%I))','public.'||t.relname,t.relname);
  IF t.relname='community_memberships' THEN expr:='(user_id=auth.uid() OR '||expr||')'; END IF;
  -- Keep community identity available for admission/closure notices; content remains gated.
  IF t.relname='communities' THEN CONTINUE; END IF;
  EXECUTE format('DROP POLICY IF EXISTS community_closure_read ON public.%I',t.relname);
  EXECUTE format('CREATE POLICY community_closure_read ON public.%I AS RESTRICTIVE FOR SELECT TO anon,authenticated USING (%s)',t.relname,expr);
 END LOOP;
END $$;
SELECT public.install_community_closure_guards();

CREATE FUNCTION public.community_closure_status(p_community uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.community_closures; can_manage boolean; members bigint; label text;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_operator(auth.uid()) OR EXISTS(
  SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid())) THEN
  RAISE EXCEPTION '공동체 접근 권한이 없습니다.';
 END IF;
 can_manage:=public.is_operator(auth.uid()) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid() AND role='admin');
 SELECT * INTO c FROM public.community_closures WHERE community_id=p_community;
 SELECT name INTO label FROM public.communities WHERE id=p_community;
 IF can_manage THEN SELECT count(*) INTO members FROM public.community_memberships WHERE community_id=p_community; END IF;
 RETURN jsonb_build_object('state',coalesce(c.state,'active'),'dueAt',c.due_at,'requestId',c.request_id,'name',label,
  'canManage',can_manage,'members',members,'expired',NOT public.closure_readable(p_community),
  'ready',public.closure_worker_ready(),
  'attempts',CASE WHEN public.is_operator(auth.uid()) THEN c.attempts END,
  'reference',CASE WHEN public.is_operator(auth.uid()) THEN c.error_reference END);
END $$;

CREATE FUNCTION public.schedule_community_closure(p_community uuid,p_name text,p_confirm boolean,p_request uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.community_closures; label text; stamp timestamptz:=clock_timestamp();
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_operator(auth.uid()) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid() AND role='admin')) THEN RAISE EXCEPTION '공동체 관리자 또는 운영자 권한이 필요합니다.'; END IF;
 IF NOT public.closure_worker_ready() THEN RAISE EXCEPTION '자동 삭제 작업이 준비되지 않았습니다.'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(782160432);
 SELECT name INTO label FROM public.communities WHERE id=p_community FOR UPDATE;
 IF label IS NULL OR p_confirm IS DISTINCT FROM true OR p_request IS NULL OR btrim(p_name) IS DISTINCT FROM btrim(label) THEN RAISE EXCEPTION '공동체 이름과 삭제 확인을 다시 확인해주세요.'; END IF;
 -- Recheck role after waiting for the transition lock.
 IF NOT (public.is_operator(auth.uid()) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid() AND role='admin')) THEN RAISE EXCEPTION '공동체 관리자 또는 운영자 권한이 필요합니다.'; END IF;
 SELECT * INTO c FROM public.community_closures WHERE community_id=p_community;
 IF c.state='scheduled' THEN RETURN; END IF;
 IF c.state IS NOT NULL AND c.state<>'cancelled' THEN RAISE EXCEPTION '폐쇄 예정 시각이 지났거나 이미 삭제 중입니다.'; END IF;
 IF EXISTS(SELECT 1 FROM public.community_closure_events WHERE request_id=p_request) THEN RAISE EXCEPTION '폐쇄 상태가 변경되었습니다. 다시 확인해주세요.'; END IF;
 stamp:=clock_timestamp();
 INSERT INTO public.community_closures(community_id,request_id,state,requested_by,requested_at,due_at,resumed_at)
 VALUES(p_community,p_request,'scheduled',auth.uid(),stamp,stamp+interval '168 hours',c.resumed_at)
 ON CONFLICT(community_id) DO UPDATE SET request_id=excluded.request_id,state='scheduled',requested_by=auth.uid(),requested_at=stamp,due_at=stamp+interval '168 hours',finished_at=NULL,attempts=0,retry_at=NULL,error_reference=NULL;
 INSERT INTO public.community_closure_events(community_id,request_id,actor_id,action) VALUES(p_community,p_request,auth.uid(),'scheduled');
 -- Cancel already queued deliveries without altering consent or schedule configuration.
 INSERT INTO public.community_closure_permits VALUES(txid_current());
 IF to_regclass('public.notification_deliveries') IS NOT NULL THEN
  UPDATE public.notification_deliveries d SET state='skipped',error_code='community_closed'
  WHERE state IN ('pending','sending') AND p_community=ANY(public.closure_scope('public.notification_deliveries',to_jsonb(d)));
 END IF;
 DELETE FROM public.community_closure_permits WHERE tx=txid_current();
END $$;

CREATE FUNCTION public.skip_closed_notification(p_delivery uuid,p_token uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.closure_delivery_allowed(p_delivery) THEN RETURN; END IF;
 UPDATE public.notification_deliveries SET state='skipped',error_code='community_closed'
 WHERE id=p_delivery AND state='sending' AND claim_token=p_token;
END $$;

CREATE FUNCTION public.cancel_community_closure(p_community uuid,p_request uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.community_closures;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(782160432);
 IF auth.uid() IS NULL OR NOT (public.is_operator(auth.uid()) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid() AND role='admin')) THEN RAISE EXCEPTION '공동체 관리자 또는 운영자 권한이 필요합니다.'; END IF;
 SELECT * INTO c FROM public.community_closures WHERE community_id=p_community FOR UPDATE;
 IF c.request_id IS DISTINCT FROM p_request THEN RAISE EXCEPTION '폐쇄 상태가 변경되었습니다. 다시 확인해주세요.'; END IF;
 IF c.state='cancelled' THEN RETURN; END IF;
 IF c.state<>'scheduled' OR c.due_at<=clock_timestamp() THEN RAISE EXCEPTION '폐쇄 예정 시각이 지났거나 이미 삭제 중입니다.'; END IF;
 UPDATE public.community_closures SET state='cancelled',resumed_at=clock_timestamp(),finished_at=clock_timestamp() WHERE community_id=p_community;
 INSERT INTO public.community_closure_events(community_id,request_id,actor_id,action) VALUES(p_community,p_request,auth.uid(),'cancelled');
END $$;

CREATE FUNCTION public.retry_community_closure(p_community uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_operator(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(782160432);
 UPDATE public.community_closures SET attempts=0,retry_at=clock_timestamp() WHERE community_id=p_community AND state='failed' AND due_at<=clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION '폐쇄 상태가 변경되었습니다. 다시 확인해주세요.'; END IF;
 INSERT INTO public.community_closure_events(community_id,request_id,actor_id,action) SELECT community_id,request_id,auth.uid(),'retry' FROM public.community_closures WHERE community_id=p_community;
END $$;

CREATE FUNCTION public.process_community_closures() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.community_closures; removed integer:=0; failed integer:=0; ref uuid; t record; cross_scope boolean; stage text;
BEGIN
 -- SQL cron and service-role only; no browser may directly invoke permanent deletion.
 IF EXISTS(SELECT 1 FROM public.maintenance_state WHERE mode<>'off') THEN RETURN jsonb_build_object('skipped',true); END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(782160432) THEN RETURN jsonb_build_object('busy',true); END IF;
 FOR c IN SELECT * FROM public.community_closures WHERE state IN ('scheduled','failed') AND due_at<=clock_timestamp()
  AND attempts<5 AND coalesce(retry_at,'-infinity')<=clock_timestamp() ORDER BY due_at LIMIT 5 FOR UPDATE
 LOOP
  UPDATE public.community_closures SET state='deleting',attempts=attempts+1 WHERE community_id=c.community_id;
  BEGIN
   stage:='dependencies';
   INSERT INTO public.community_closure_permits VALUES(txid_current());
   IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE contype='f' AND confrelid='public.communities'::regclass AND confdeltype<>'c') THEN
    RAISE EXCEPTION 'Community dependency requires reviewed cascade handling';
   END IF;
   -- Refuse unknown unscoped Storage dependencies instead of claiming a partial deletion succeeded.
   stage:='external_assets';
   IF to_regclass('storage.objects') IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE c.community_id::text||'/%' OR name LIKE 'communities/'||c.community_id::text||'/%') THEN
     RAISE EXCEPTION 'External assets require cleanup';
    END IF;
   END IF;
   -- An invalid cross-community FK must not cascade a change into a surviving community.
   stage:='cross_scope';
   FOR t IN SELECT k.conrelid::regclass child_table,k.confrelid::regclass parent_table,a.attname child_key,b.attname parent_key
    FROM pg_catalog.pg_constraint k
    JOIN pg_catalog.pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
    JOIN pg_catalog.pg_attribute b ON b.attrelid=k.confrelid AND b.attnum=k.confkey[1]
    JOIN pg_catalog.pg_attribute cc ON cc.attrelid=k.conrelid AND cc.attname='community_id' AND NOT cc.attisdropped
    JOIN pg_catalog.pg_attribute pc ON pc.attrelid=k.confrelid AND pc.attname='community_id' AND NOT pc.attisdropped
    JOIN pg_catalog.pg_class ct ON ct.oid=k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=ct.relnamespace
    WHERE n.nspname='public' AND k.contype='f' AND array_length(k.conkey,1)=1
   LOOP
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %s child JOIN %s parent ON child.%I=parent.%I WHERE child.community_id<>parent.community_id AND (child.community_id=$1 OR parent.community_id=$1))',t.child_table,t.parent_table,t.child_key,t.parent_key)
     INTO cross_scope USING c.community_id;
    IF cross_scope THEN RAISE EXCEPTION 'Cross-community dependency requires repair'; END IF;
   END LOOP;
   -- Non-FK community_id tables are removed explicitly; ordinary descendants cascade atomically.
   stage:='database';
   FOR t IN SELECT a.attrelid::regclass AS tab FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class k ON k.oid=a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=k.relnamespace WHERE n.nspname='public' AND a.attname='community_id'
    AND NOT a.attisdropped AND k.relkind='r' AND k.relname NOT LIKE 'community_closure%'
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint f WHERE f.conrelid=a.attrelid AND f.contype='f' AND a.attnum=ANY(f.conkey) AND f.confrelid='public.communities'::regclass)
   LOOP EXECUTE format('DELETE FROM %s WHERE community_id=$1',t.tab) USING c.community_id; END LOOP;
   DELETE FROM public.communities WHERE id=c.community_id;
   DELETE FROM public.community_closure_permits WHERE tx=txid_current();
   UPDATE public.community_closures SET state='deleted',finished_at=clock_timestamp(),error_reference=NULL WHERE community_id=c.community_id;
   INSERT INTO public.community_closure_events(community_id,request_id,action) VALUES(c.community_id,c.request_id,'deleted');
   removed:=removed+1;
  EXCEPTION WHEN OTHERS THEN
   ref:=gen_random_uuid();
   UPDATE public.community_closures SET state='failed',error_reference=ref,retry_at=clock_timestamp()+interval '5 minutes' WHERE community_id=c.community_id;
   INSERT INTO public.community_closure_events(community_id,request_id,action,reference) VALUES(c.community_id,c.request_id,'failed',ref);
   RAISE LOG 'community closure failure reference=% stage=% sqlstate=%',ref,stage,SQLSTATE;
   failed:=failed+1;
  END;
 END LOOP;
 DELETE FROM public.community_closure_events WHERE created_at<clock_timestamp()-interval '90 days';
 DELETE FROM public.community_closures WHERE state IN ('deleted','cancelled') AND finished_at<clock_timestamp()-interval '90 days';
 RETURN jsonb_build_object('deleted',removed,'failed',failed);
END $$;

-- Admission is session-scoped and returns no other users or private records.
CREATE FUNCTION public.community_closure_admission() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.community_memberships; blocked boolean;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 SELECT * INTO m FROM public.community_memberships WHERE user_id=auth.uid() AND public.closure_readable(community_id) ORDER BY created_at DESC,id LIMIT 1;
 SELECT EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id=auth.uid() AND NOT public.closure_readable(community_id)) INTO blocked;
 RETURN jsonb_build_object('membershipId',m.id,'blocked',blocked);
END $$;

-- Preserve reads throughout the grace period. Background delivery has its own write fence.
ALTER FUNCTION public.community_module_enabled(uuid,text) RENAME TO community_module_enabled_before_closure;
CREATE FUNCTION public.community_module_enabled(p_community_id uuid,p_module text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.closure_readable(p_community_id) AND public.community_module_enabled_before_closure(p_community_id,p_module);
$$;
REVOKE ALL ON FUNCTION public.community_module_enabled_before_closure(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.prayer_notification_eligible(uuid,uuid,date) RENAME TO prayer_notification_before_closure;
CREATE FUNCTION public.prayer_notification_eligible(p_schedule uuid,p_user uuid,p_date date) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.notification_schedules WHERE id=p_schedule AND public.closure_writable(community_id))
 AND public.prayer_notification_before_closure(p_schedule,p_user,p_date);
$$;
ALTER FUNCTION public.notification_item_eligible(uuid,uuid,timestamptz) RENAME TO notification_item_before_closure;
CREATE FUNCTION public.notification_item_eligible(p_id uuid,p_user uuid,p_due timestamptz) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.notification_items WHERE id=p_id AND (community_id IS NULL OR public.closure_writable(community_id)))
 AND public.notification_item_before_closure(p_id,p_user,p_due);
$$;
REVOKE ALL ON FUNCTION public.prayer_notification_before_closure(uuid,uuid,date),public.notification_item_before_closure(uuid,uuid,timestamptz),public.prayer_notification_eligible(uuid,uuid,date),public.notification_item_eligible(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prayer_notification_eligible(uuid,uuid,date),public.notification_item_eligible(uuid,uuid,timestamptz) TO service_role;

-- RPC bodies in existing migrations may bypass RLS. Their member/admin helper also gates expiry.
CREATE OR REPLACE FUNCTION public.module_community_member(p_community_id uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.closure_readable(p_community_id) AND auth.uid() IS NOT NULL AND (public.is_operator(auth.uid()) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community_id AND user_id=auth.uid()));
$$;
CREATE OR REPLACE FUNCTION public.module_community_admin(p_community_id uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.closure_readable(p_community_id) AND auth.uid() IS NOT NULL AND (public.is_operator(auth.uid()) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community_id AND user_id=auth.uid() AND role IN ('admin','sub_admin')));
$$;

CREATE FUNCTION public.closure_delivery_allowed(p_delivery uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb; c uuid; resume timestamptz; stamp timestamptz;
BEGIN
 SELECT to_jsonb(x) INTO d FROM public.notification_deliveries x WHERE id=p_delivery;
 IF d IS NULL THEN RETURN false; END IF;
 SELECT scheduled_at INTO stamp FROM public.notification_rounds WHERE id=(d->>'round_id')::uuid;
 FOREACH c IN ARRAY public.closure_scope('public.notification_deliveries',d) LOOP
  IF NOT public.closure_writable(c) THEN RETURN false; END IF;
  SELECT resumed_at INTO resume FROM public.community_closures WHERE community_id=c;
  IF resume IS NOT NULL AND stamp<resume THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;

ALTER FUNCTION public.claim_notification_type(text) RENAME TO claim_notification_before_closure;
CREATE FUNCTION public.claim_notification_type(p_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb;
BEGIN
 -- Bound the skipped backlog so one worker cannot monopolize the scheduler.
 FOR i IN 1..50 LOOP
  item:=public.claim_notification_before_closure(p_kind);
  IF item IS NULL THEN RETURN NULL; END IF;
  IF public.closure_delivery_allowed((item->>'id')::uuid) THEN RETURN item; END IF;
  PERFORM public.skip_closed_notification((item->>'id')::uuid,(item->>'token')::uuid);
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.claim_notification_before_closure(text),public.claim_notification_type(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_notification_type(text) TO service_role;

CREATE FUNCTION public.community_closure_jobs() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_operator(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('community',c.community_id,'name',n.name,'state',c.state,'dueAt',c.due_at,'attempts',c.attempts,'reference',c.error_reference,
  'members',(SELECT count(*) FROM public.community_memberships m WHERE m.community_id=c.community_id))
  ORDER BY c.due_at DESC) FROM public.community_closures c LEFT JOIN public.communities n ON n.id=c.community_id WHERE c.state<>'cancelled'),'[]'::jsonb);
END $$;

DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure signature FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND (p.proname LIKE 'closure_%' OR p.proname LIKE '%community_closure%' OR p.proname='guard_community_closure') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.closure_row_readable(regclass,jsonb),public.closure_readable(uuid) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.community_closure_status(uuid),public.community_closure_admission(),public.schedule_community_closure(uuid,text,boolean,uuid),public.cancel_community_closure(uuid,uuid),public.retry_community_closure(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_closure_jobs() TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_community_closures(),public.closure_delivery_allowed(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.skip_closed_notification(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.skip_closed_notification(uuid,uuid) TO service_role;
CREATE FUNCTION public.search_communities_with_closure(p_query text)
RETURNS TABLE(id uuid,name text,closing boolean,due_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT n.id,n.name,coalesce(c.state='scheduled',false),CASE WHEN c.state='scheduled' THEN c.due_at END
 FROM public.communities n LEFT JOIN public.community_closures c ON c.community_id=n.id
 WHERE auth.uid() IS NOT NULL AND length(btrim(p_query))>0 AND public.closure_readable(n.id)
 AND n.name ILIKE '%'||left(btrim(p_query),100)||'%' ORDER BY n.name,n.id LIMIT 20;
$$;
REVOKE ALL ON FUNCTION public.search_communities_with_closure(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.search_communities_with_closure(text) TO authenticated;

CREATE FUNCTION public.leave_closed_community(p_community uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock_shared(782160432);
 IF auth.uid() IS NULL OR public.closure_writable(p_community) THEN RAISE EXCEPTION '폐쇄 예정인 소속 공동체만 탈퇴할 수 있습니다.'; END IF;
 DELETE FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION '공동체 소속을 확인해주세요.'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.leave_closed_community(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.leave_closed_community(uuid) TO authenticated;
-- Include the new private tables in the existing global maintenance write fence.
SELECT public.install_maintenance_guards();
CREATE OR REPLACE FUNCTION public.create_community_with_admin(p_id uuid, p_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
  IF p_id IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION '공동체 이름과 요청을 확인해주세요.';
  END IF;
  PERFORM 1 FROM auth.users WHERE id = actor FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.communities WHERE id = p_id) THEN
    IF EXISTS (SELECT 1 FROM public.community_memberships WHERE community_id = p_id AND user_id = actor AND role = 'admin') THEN
      RETURN p_id;
    END IF;
    RAISE EXCEPTION '이미 사용 중인 요청입니다. 현재 소속을 확인해주세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.community_memberships WHERE user_id = actor AND public.closure_readable(community_id)) THEN
    RAISE EXCEPTION '이미 소속된 공동체가 있습니다. 현재 소속을 확인해주세요.';
  END IF;
  INSERT INTO public.communities(id, name) VALUES (p_id, btrim(p_name));
  INSERT INTO public.community_memberships(community_id, user_id, role) VALUES (p_id, actor, 'admin');
  RETURN p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_community_with_admin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_community_with_admin(uuid, text) TO authenticated;


NOTIFY pgrst,'reload schema';
COMMIT;
