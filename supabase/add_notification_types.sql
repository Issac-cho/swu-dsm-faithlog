-- Apply after add_prayer_notification_recurrence.sql. Existing prayer settings and consent are preserved.
BEGIN;
ALTER TABLE public.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE public.notification_preferences ADD CONSTRAINT notification_preferences_kind_check CHECK(kind IN ('community_prayer','community_announcement'));
ALTER TABLE public.notification_preferences ADD COLUMN enabled_at timestamptz;
CREATE TABLE public.notification_global_preferences(
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 personal_enabled boolean NOT NULL DEFAULT false, operator_enabled boolean NOT NULL DEFAULT false,
 personal_enabled_at timestamptz, operator_enabled_at timestamptz
);
CREATE TABLE public.notification_items(
 id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('community_announcement','personal','operator_announcement')),
 community_id uuid REFERENCES public.communities(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 audience text NOT NULL CHECK(audience IN ('community','self','all','admins')),
 title text NOT NULL, body text NOT NULL,
 scheduled_at timestamptz, next_run_at timestamptz, repeat_hours integer CHECK(repeat_hours IN (24,12,6,3,2,1)), end_date date,
 state text NOT NULL CHECK(state IN ('draft','scheduled','sending','sent','paused','held','cancelled','expired','deleted')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz,
 CHECK((kind='community_announcement' AND community_id IS NOT NULL AND audience='community' AND repeat_hours IS NULL AND end_date IS NULL)
 OR (kind='personal' AND community_id IS NULL AND audience='self')
 OR (kind='operator_announcement' AND community_id IS NULL AND audience IN ('all','admins') AND repeat_hours IS NULL AND end_date IS NULL)),
 CHECK(state IN ('draft','deleted') OR scheduled_at IS NOT NULL)
);
CREATE INDEX ON public.notification_items(scheduled_at) WHERE state='scheduled';
CREATE TABLE public.notification_item_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, item_id uuid NOT NULL REFERENCES public.notification_items(id) ON DELETE CASCADE,
 actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL, action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.notification_rounds ALTER COLUMN schedule_id DROP NOT NULL;
ALTER TABLE public.notification_rounds ADD COLUMN item_id uuid REFERENCES public.notification_items(id) ON DELETE CASCADE;
ALTER TABLE public.notification_rounds ADD CONSTRAINT notification_round_source CHECK(num_nonnulls(schedule_id,item_id)=1);
ALTER TABLE public.notification_rounds ADD CONSTRAINT notification_item_round_unique UNIQUE(item_id,scheduled_at);
ALTER TABLE public.notification_global_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_item_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_global_preferences,public.notification_items,public.notification_item_events FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.notification_global_preferences,public.notification_items TO authenticated;
GRANT ALL ON public.notification_global_preferences,public.notification_items,public.notification_item_events TO service_role;
CREATE POLICY global_preference_owner ON public.notification_global_preferences FOR SELECT TO authenticated USING(user_id=auth.uid());

CREATE FUNCTION public.notification_account_active(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM auth.users u JOIN public.profiles p ON p.id=u.id WHERE u.id=p_user
 AND (to_jsonb(u)->>'deleted_at') IS NULL AND coalesce((to_jsonb(u)->>'banned_until')::timestamptz,'-infinity')<=now());
$$;
CREATE FUNCTION public.notification_admin_role(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id=p_user AND role IN ('admin','sub_admin'));
$$;
CREATE FUNCTION public.notification_item_manager(p_item uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.notification_items n WHERE n.id=p_item AND n.state<>'deleted' AND (
 (n.kind='personal' AND n.owner_id=auth.uid()) OR (n.kind='operator_announcement' AND public.is_operator(auth.uid()))
 OR (n.kind='community_announcement' AND public.module_community_admin(n.community_id))));
$$;
CREATE FUNCTION public.notification_item_reader(p_item uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.notification_account_active(auth.uid()) AND EXISTS(SELECT 1 FROM public.notification_items n WHERE n.id=p_item AND n.state<>'deleted' AND (
 (n.kind='personal' AND n.owner_id=auth.uid()) OR
 (n.kind<>'personal' AND (public.notification_item_manager(n.id) OR (n.published_at IS NOT NULL AND (
 (n.kind='community_announcement' AND EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=n.community_id AND user_id=auth.uid())) OR
 (n.kind='operator_announcement' AND (n.audience='all' OR public.notification_admin_role(auth.uid())))
 ))))));
$$;
CREATE POLICY notification_item_read ON public.notification_items FOR SELECT TO authenticated USING(public.notification_item_reader(id));

CREATE FUNCTION public.set_notification_preference(p_kind text,p_community uuid,p_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.notification_account_active(auth.uid()) OR p_enabled IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 IF p_kind='community_announcement' THEN
  IF NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid()) THEN RAISE EXCEPTION '공동체 소속을 확인해주세요.'; END IF;
  IF p_enabled AND NOT public.community_module_enabled(p_community,'notifications') THEN RAISE EXCEPTION '공동체에서 알림을 중지했습니다.'; END IF;
  INSERT INTO public.notification_preferences(user_id,community_id,kind,enabled,enabled_at)
  VALUES(auth.uid(),p_community,p_kind,p_enabled,CASE WHEN p_enabled THEN clock_timestamp() END)
  ON CONFLICT(user_id,community_id,kind) DO UPDATE SET enabled=EXCLUDED.enabled,
   enabled_at=CASE WHEN EXCLUDED.enabled AND NOT notification_preferences.enabled THEN clock_timestamp() ELSE notification_preferences.enabled_at END;
 ELSIF p_kind IN ('personal','operator_announcement') AND p_community IS NULL THEN
  INSERT INTO public.notification_global_preferences(user_id) VALUES(auth.uid()) ON CONFLICT DO NOTHING;
  IF p_kind='personal' THEN
   UPDATE public.notification_global_preferences SET personal_enabled=p_enabled,
    personal_enabled_at=CASE WHEN p_enabled AND NOT personal_enabled THEN clock_timestamp() ELSE personal_enabled_at END WHERE user_id=auth.uid();
  ELSE
   UPDATE public.notification_global_preferences SET operator_enabled=p_enabled,
    operator_enabled_at=CASE WHEN p_enabled AND NOT operator_enabled THEN clock_timestamp() ELSE operator_enabled_at END WHERE user_id=auth.uid();
  END IF;
 ELSE RAISE EXCEPTION '수신 설정을 확인해주세요.'; END IF;
END; $$;

CREATE FUNCTION public.save_notification_item(p_id uuid,p_kind text,p_community uuid,p_title text,p_body text,p_audience text,
 p_when timestamptz,p_repeat integer,p_end date,p_mode text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous public.notification_items; item_state text; sender uuid:=auth.uid();
BEGIN
 IF NOT public.notification_account_active(sender) THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 IF p_kind='community_announcement' THEN
  IF NOT public.module_community_admin(p_community) OR NOT public.community_module_enabled(p_community,'notifications') OR p_audience<>'community' THEN RAISE EXCEPTION '공동체 관리자 권한과 알림 모듈을 확인해주세요.'; END IF;
 ELSIF p_kind='operator_announcement' THEN
  IF NOT public.is_operator(sender) OR p_community IS NOT NULL OR p_audience NOT IN ('all','admins') THEN RAISE EXCEPTION '운영자 권한과 대상을 확인해주세요.'; END IF;
 ELSIF p_kind='personal' THEN
  IF p_community IS NOT NULL OR p_audience<>'self' OR p_mode='now' THEN RAISE EXCEPTION '개인 예약을 확인해주세요.'; END IF;
 ELSE RAISE EXCEPTION '알림 종류를 확인해주세요.'; END IF;
 IF p_id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('draft','schedule','now') OR p_title IS NULL OR p_body IS NULL
  OR length(btrim(p_title)) NOT BETWEEN 1 AND 400 OR length(btrim(p_body)) NOT BETWEEN 1 AND 1600
  OR (p_kind<>'personal' AND (p_repeat IS NOT NULL OR p_end IS NOT NULL))
  OR (p_repeat IS NOT NULL AND p_repeat NOT IN (24,12,6,3,2,1)) THEN RAISE EXCEPTION '알림 입력을 확인해주세요.'; END IF;
 -- A per-owner lock also enforces the personal reservation limit under concurrent creation.
 PERFORM 1 FROM auth.users WHERE id=sender FOR UPDATE;
 SELECT * INTO previous FROM public.notification_items WHERE id=p_id FOR UPDATE;
 IF FOUND THEN
  IF previous.kind<>p_kind OR previous.community_id IS DISTINCT FROM p_community OR NOT public.notification_item_manager(p_id) THEN RAISE EXCEPTION '접근 권한이 없습니다.'; END IF;
  IF previous.kind<>'personal' AND (previous.published_at IS NOT NULL OR previous.state IN ('sending','sent')) THEN
   IF p_mode='now' AND previous.title=btrim(p_title) AND previous.body=btrim(p_body) AND previous.audience=p_audience THEN RETURN p_id; END IF;
   RAISE EXCEPTION '발송이 시작된 알림은 수정할 수 없습니다.';
  END IF;
 END IF;
 IF p_mode='now' THEN p_when:=clock_timestamp(); END IF;
 IF p_mode<>'draft' AND (p_when IS NULL OR (p_when<=now() AND NOT(p_kind='personal' AND previous.scheduled_at IS NOT DISTINCT FROM p_when AND p_repeat IS NOT NULL))) THEN
  RAISE EXCEPTION '미래 날짜와 시각을 선택해주세요.';
 END IF;
 IF p_end IS NOT NULL AND (p_when IS NULL OR p_end<(p_when AT TIME ZONE 'Asia/Seoul')::date) THEN RAISE EXCEPTION '종료 날짜를 확인해주세요.'; END IF;
 IF p_kind='personal' AND p_mode<>'draft' AND (SELECT count(*) FROM public.notification_items WHERE owner_id=sender AND kind='personal' AND state IN ('scheduled','sending') AND id<>p_id)>=10 THEN
  RAISE EXCEPTION '활성 개인 예약은 최대 10개입니다.';
 END IF;
 item_state:=CASE WHEN p_mode='draft' THEN 'draft' ELSE 'scheduled' END;
 INSERT INTO public.notification_items(id,kind,community_id,owner_id,audience,title,body,scheduled_at,next_run_at,repeat_hours,end_date,state)
 VALUES(p_id,p_kind,p_community,sender,p_audience,btrim(p_title),btrim(p_body),p_when,CASE WHEN p_mode='draft' THEN NULL WHEN p_repeat IS NOT NULL AND p_when<=now() THEN
 p_when+(floor(extract(epoch FROM (now()-p_when))/(p_repeat*3600))+1)*make_interval(hours=>p_repeat) ELSE p_when END,p_repeat,p_end,item_state)
 ON CONFLICT(id) DO UPDATE SET owner_id=sender,audience=EXCLUDED.audience,title=EXCLUDED.title,body=EXCLUDED.body,
 scheduled_at=EXCLUDED.scheduled_at,next_run_at=EXCLUDED.next_run_at,repeat_hours=EXCLUDED.repeat_hours,end_date=EXCLUDED.end_date,state=item_state,
 updated_at=CASE WHEN p_mode='now' THEN p_when ELSE clock_timestamp() END;
 INSERT INTO public.notification_item_events(item_id,actor_id,action) VALUES(p_id,sender,p_mode);
 RETURN p_id;
END; $$;

CREATE FUNCTION public.control_notification_item(p_id uuid,p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n public.notification_items;
BEGIN
 IF NOT public.notification_item_manager(p_id) THEN RAISE EXCEPTION '접근 권한이 없습니다.'; END IF;
 PERFORM 1 FROM auth.users WHERE id=auth.uid() FOR UPDATE;
 SELECT * INTO n FROM public.notification_items WHERE id=p_id FOR UPDATE;
 IF p_action='cancel' AND n.kind<>'personal' AND n.state NOT IN ('sent','deleted') THEN
  UPDATE public.notification_items SET state='cancelled',updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_action='pause' AND n.kind='personal' AND n.state IN ('scheduled','sending') THEN
  UPDATE public.notification_items SET state='paused',updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_action='resume' AND n.kind='personal' AND n.state='paused' THEN
  PERFORM 1 FROM auth.users WHERE id=auth.uid() FOR UPDATE;
  IF (SELECT count(*) FROM public.notification_items WHERE owner_id=auth.uid() AND kind='personal' AND state IN ('scheduled','sending'))>=10 THEN RAISE EXCEPTION '활성 개인 예약은 최대 10개입니다.'; END IF;
  UPDATE public.notification_items SET state=CASE WHEN (repeat_hours IS NULL AND scheduled_at<=now()) OR (end_date IS NOT NULL AND end_date<(now() AT TIME ZONE 'Asia/Seoul')::date) THEN 'expired' ELSE 'scheduled' END,
   next_run_at=CASE WHEN scheduled_at>now() THEN scheduled_at WHEN repeat_hours IS NOT NULL THEN scheduled_at+(floor(extract(epoch FROM (now()-scheduled_at))/(repeat_hours*3600))+1)*make_interval(hours=>repeat_hours) ELSE scheduled_at END,
   updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_action='delete' AND n.kind='personal' THEN
  UPDATE public.notification_items SET state='deleted',title='',body='',updated_at=clock_timestamp() WHERE id=p_id;
  UPDATE public.notification_rounds SET message='{}' WHERE item_id=p_id;
 ELSE RAISE EXCEPTION '현재 상태에서는 실행할 수 없습니다.'; END IF;
 INSERT INTO public.notification_item_events(item_id,actor_id,action) VALUES(p_id,auth.uid(),p_action);
END; $$;

CREATE FUNCTION public.notification_sender_active(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.notification_items n WHERE n.id=p_id AND public.notification_account_active(n.owner_id) AND (
 n.kind='personal' OR (n.kind='operator_announcement' AND public.is_operator(n.owner_id)) OR
 (n.kind='community_announcement' AND (public.is_operator(n.owner_id) OR EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=n.community_id AND user_id=n.owner_id AND role IN ('admin','sub_admin'))))));
$$;
CREATE FUNCTION public.notification_item_eligible(p_id uuid,p_user uuid,p_due timestamptz) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.notification_account_active(p_user) AND public.notification_sender_active(p_id) AND EXISTS(
 SELECT 1 FROM public.notification_items n WHERE n.id=p_id AND n.state IN ('scheduled','sending') AND p_due>=n.updated_at AND (
 (n.kind='community_announcement' AND public.community_module_enabled(n.community_id,'notifications')
  AND EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=n.community_id AND user_id=p_user)
  AND EXISTS(SELECT 1 FROM public.notification_preferences WHERE user_id=p_user AND community_id=n.community_id AND kind='community_announcement' AND enabled AND enabled_at<=p_due)) OR
 (n.kind='personal' AND n.owner_id=p_user AND (n.end_date IS NULL OR (now() AT TIME ZONE 'Asia/Seoul')::date<=n.end_date) AND EXISTS(SELECT 1 FROM public.notification_global_preferences WHERE user_id=p_user AND personal_enabled AND personal_enabled_at<=p_due)) OR
 (n.kind='operator_announcement' AND (n.audience='all' OR public.notification_admin_role(p_user))
  AND EXISTS(SELECT 1 FROM public.notification_global_preferences WHERE user_id=p_user AND operator_enabled AND operator_enabled_at<=p_due))));
$$;

CREATE FUNCTION public.notification_audience_preview(p_kind text,p_community uuid,p_audience text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT((p_kind='personal' AND p_community IS NULL AND p_audience='self') OR
 (p_kind='community_announcement' AND p_audience='community' AND public.module_community_admin(p_community)) OR
 (p_kind='operator_announcement' AND p_community IS NULL AND p_audience IN ('all','admins') AND public.is_operator(auth.uid()))) THEN RAISE EXCEPTION '접근 권한이 없습니다.'; END IF;
 WITH candidates AS (
  SELECT u.id,CASE WHEN p_kind='personal' THEN coalesce(g.personal_enabled,false) WHEN p_kind='operator_announcement' THEN coalesce(g.operator_enabled,false)
   ELSE EXISTS(SELECT 1 FROM public.notification_preferences p WHERE p.user_id=u.id AND p.community_id=p_community AND p.kind='community_announcement' AND p.enabled) END AS consent
  FROM auth.users u LEFT JOIN public.notification_global_preferences g ON g.user_id=u.id WHERE public.notification_account_active(u.id) AND (
   (p_kind='personal' AND u.id=auth.uid()) OR (p_kind='community_announcement' AND EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id=u.id AND community_id=p_community)) OR
   (p_kind='operator_announcement' AND (p_audience='all' OR public.notification_admin_role(u.id))))
 ) SELECT jsonb_build_object('accounts',count(*),'subscribed',count(*) FILTER(WHERE consent),
  'devices',(SELECT count(*) FROM public.push_devices d JOIN candidates c ON c.id=d.user_id WHERE c.consent AND d.active)) INTO result FROM candidates;
 RETURN result;
END; $$;

CREATE FUNCTION public.notification_management(p_kind text,p_community uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; available boolean:=true; label text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 IF p_kind='community_announcement' AND public.module_community_admin(p_community) THEN
  available:=public.community_module_enabled(p_community,'notifications'); SELECT name INTO label FROM public.communities WHERE id=p_community;
 ELSIF p_kind='operator_announcement' AND p_community IS NULL AND public.is_operator(auth.uid()) THEN label:='운영자 알림';
 ELSIF p_kind='personal' AND p_community IS NULL THEN label:='내 알림';
 ELSE RAISE EXCEPTION '접근 권한이 없습니다.'; END IF;
 SELECT coalesce(jsonb_agg(row_data ORDER BY is_active DESC,created_at DESC),'[]') INTO result FROM (
  SELECT n.created_at,(n.state IN ('scheduled','sending','paused','held')) AS is_active,to_jsonb(n)||jsonb_build_object('counts',(SELECT jsonb_build_object('total',count(*),'accounts',count(DISTINCT d.user_id),
   'accepted',count(*) FILTER(WHERE d.state='accepted'),'skipped',count(*) FILTER(WHERE d.state='skipped'),
   'pending',count(*) FILTER(WHERE d.state IN ('pending','sending')),'failed',count(*) FILTER(WHERE d.state IN ('failed','expired','unknown')))
   FROM public.notification_deliveries d JOIN public.notification_rounds r ON r.id=d.round_id WHERE r.item_id=n.id)) ||
  jsonb_build_object('events',(SELECT coalesce(jsonb_agg(event_data ORDER BY event_time DESC),'[]') FROM (
   SELECT e.created_at AS event_time,jsonb_build_object('action',e.action,'actor',coalesce(p.name,'삭제된 계정'),'at',e.created_at) AS event_data
   FROM public.notification_item_events e LEFT JOIN public.profiles p ON p.id=e.actor_id WHERE e.item_id=n.id ORDER BY e.created_at DESC LIMIT 5
  ) recent_events)) AS row_data
  FROM public.notification_items n WHERE n.kind=p_kind AND n.state<>'deleted' AND
   CASE WHEN p_kind='personal' THEN n.owner_id=auth.uid() WHEN p_kind='community_announcement' THEN n.community_id=p_community ELSE true END
  ORDER BY (n.state IN ('scheduled','sending','paused','held')) DESC,n.created_at DESC LIMIT 100
 ) rows;
 RETURN jsonb_build_object('items',result,'active',available,'label',label);
END; $$;

CREATE FUNCTION public.pause_announcement_queue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF ('notifications'=ANY(NEW.enabled_modules)) IS DISTINCT FROM ('notifications'=ANY(OLD.enabled_modules)) THEN
  UPDATE public.notification_items SET state=CASE WHEN state='sending' THEN 'cancelled' ELSE 'expired' END,updated_at=clock_timestamp()
  WHERE community_id=NEW.community_id AND kind='community_announcement' AND (state='sending' OR (state='scheduled' AND scheduled_at<=clock_timestamp()));
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER announcement_module_barrier AFTER UPDATE ON public.community_modules FOR EACH ROW EXECUTE FUNCTION public.pause_announcement_queue();

CREATE FUNCTION public.enqueue_notification_items() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n public.notification_items; due timestamptz; expiry timestamptz; rid uuid; processed integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(724019227) THEN RETURN 0; END IF;
 DELETE FROM public.notification_item_events WHERE created_at<now()-interval '90 days';
 DELETE FROM public.notification_items WHERE kind<>'personal' AND created_at<now()-interval '90 days' AND state IN ('sent','expired','cancelled','draft','held');
 DELETE FROM public.notification_items WHERE kind='personal' AND state='deleted' AND updated_at<now()-interval '30 days';
 FOR n IN SELECT * FROM public.notification_items WHERE state='scheduled' AND next_run_at<=now() ORDER BY next_run_at LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  IF NOT public.notification_sender_active(n.id) THEN UPDATE public.notification_items SET state='held' WHERE id=n.id; CONTINUE; END IF;
  IF n.kind='community_announcement' AND NOT public.community_module_enabled(n.community_id,'notifications') THEN
   UPDATE public.notification_items SET state='expired' WHERE id=n.id; CONTINUE;
  END IF;
  due:=n.next_run_at;
  IF n.repeat_hours IS NOT NULL THEN due:=n.scheduled_at+floor(extract(epoch FROM (now()-n.scheduled_at))/(n.repeat_hours*3600))*make_interval(hours=>n.repeat_hours); END IF;
  IF n.end_date IS NOT NULL AND (due AT TIME ZONE 'Asia/Seoul')::date>n.end_date THEN UPDATE public.notification_items SET state='expired' WHERE id=n.id; CONTINUE; END IF;
  expiry:=due+CASE WHEN n.kind='personal' THEN interval '15 minutes' ELSE interval '24 hours' END;
  IF n.end_date IS NOT NULL THEN expiry:=least(expiry,(n.end_date+1)::timestamp AT TIME ZONE 'Asia/Seoul'); END IF;
  IF expiry>now() THEN
   INSERT INTO public.notification_rounds(item_id,scheduled_at,expires_at,message)
   VALUES(n.id,due,expiry,jsonb_build_object('title',n.title,'body',n.body)) ON CONFLICT(item_id,scheduled_at) DO NOTHING RETURNING id INTO rid;
   IF FOUND THEN
    INSERT INTO public.notification_deliveries(round_id,device_id,user_id)
    SELECT rid,d.id,d.user_id FROM public.push_devices d WHERE d.active AND public.notification_item_eligible(n.id,d.user_id,due);
    UPDATE public.notification_items SET published_at=coalesce(published_at,now()) WHERE id=n.id;
    INSERT INTO public.notification_item_events(item_id,actor_id,action) VALUES(n.id,n.owner_id,'dispatch');
   END IF;
  END IF;
  IF n.repeat_hours IS NOT NULL THEN
   UPDATE public.notification_items SET next_run_at=due+make_interval(hours=>n.repeat_hours) WHERE id=n.id;
  ELSE
   UPDATE public.notification_items SET state=CASE WHEN expiry<=now() THEN 'expired'
    WHEN EXISTS(SELECT 1 FROM public.notification_deliveries d JOIN public.notification_rounds r ON r.id=d.round_id WHERE r.item_id=n.id AND d.state IN ('pending','sending')) THEN 'sending' ELSE 'sent' END WHERE id=n.id;
  END IF;
  processed:=processed+1;
 END LOOP;
 RETURN processed;
END; $$;

CREATE FUNCTION public.claim_notification_type(p_kind text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; r public.notification_rounds; s public.notification_schedules; n public.notification_items; dev public.push_devices;
 token uuid:=gen_random_uuid(); valid boolean; label text;
BEGIN
 FOR d IN SELECT delivery.* FROM public.notification_deliveries delivery JOIN public.notification_rounds round ON round.id=delivery.round_id
 LEFT JOIN public.notification_items source ON source.id=round.item_id
 WHERE delivery.state='pending' AND delivery.next_attempt_at<=now() AND
 (p_kind IS NULL OR (p_kind='community_prayer' AND round.schedule_id IS NOT NULL) OR source.kind=p_kind)
 ORDER BY delivery.next_attempt_at LIMIT 100 FOR UPDATE OF delivery SKIP LOCKED LOOP
  SELECT * INTO r FROM public.notification_rounds WHERE id=d.round_id;
  SELECT * INTO dev FROM public.push_devices WHERE id=d.device_id;
  valid:=dev.id IS NOT NULL AND dev.active AND dev.user_id=d.user_id;
  IF r.expires_at<=now() THEN UPDATE public.notification_deliveries SET state='expired' WHERE id=d.id; CONTINUE; END IF;
  IF r.schedule_id IS NOT NULL THEN
   SELECT * INTO s FROM public.notification_schedules WHERE id=r.schedule_id;
   valid:=valid AND s.updated_at<=r.scheduled_at AND (r.scheduled_at AT TIME ZONE 'Asia/Seoul')::date=(now() AT TIME ZONE 'Asia/Seoul')::date
    AND public.prayer_notification_eligible(s.id,d.user_id,(now() AT TIME ZONE 'Asia/Seoul')::date);
   label:='함께 기도해요';
  ELSE
   SELECT * INTO n FROM public.notification_items WHERE id=r.item_id;
   IF NOT public.notification_sender_active(n.id) AND n.state IN ('scheduled','sending') THEN UPDATE public.notification_items SET state='held' WHERE id=n.id; END IF;
   valid:=valid AND public.notification_item_eligible(n.id,d.user_id,r.scheduled_at);
   label:=CASE n.kind WHEN 'personal' THEN '개인 알림' WHEN 'operator_announcement' THEN '운영자 알림' ELSE (SELECT name FROM public.communities WHERE id=n.community_id) END;
  END IF;
  IF valid IS DISTINCT FROM true THEN UPDATE public.notification_deliveries SET state='skipped' WHERE id=d.id; CONTINUE; END IF;
  UPDATE public.notification_deliveries SET state='sending',attempts=attempts+1,claimed_at=now(),claim_token=token WHERE id=d.id;
  RETURN jsonb_build_object('id',d.id,'token',token,'device_id',dev.id,'endpoint',dev.endpoint,'keys',dev.keys,'title',r.message->>'title',
   'body',r.message->>'body','campaign',CASE WHEN r.schedule_id IS NOT NULL THEN s.campaign_id END,'item',r.item_id,
   'kind',CASE WHEN r.item_id IS NULL THEN 'community_prayer' ELSE n.kind END,'label',label,'round',r.id,'expires_at',r.expires_at);
 END LOOP;
 -- Reconcile one-off rounds whose remaining recipients were skipped or expired.
 UPDATE public.notification_items i SET state='sent' WHERE i.state='sending' AND NOT EXISTS(
  SELECT 1 FROM public.notification_deliveries finished_delivery JOIN public.notification_rounds finished_round ON finished_round.id=finished_delivery.round_id WHERE finished_round.item_id=i.id AND finished_delivery.state IN ('pending','sending'));
 RETURN NULL;
END; $$;
CREATE OR REPLACE FUNCTION public.claim_notification_delivery() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT public.claim_notification_type(NULL);
$$;
CREATE OR REPLACE FUNCTION public.finish_notification_delivery(p_id uuid,p_token uuid,p_result text,p_code text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.notification_deliveries; source_id uuid;
BEGIN
 SELECT * INTO d FROM public.notification_deliveries WHERE id=p_id AND state='sending' AND claim_token=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_result='retry' AND d.attempts<3 THEN
  UPDATE public.notification_deliveries SET state='pending',next_attempt_at=now()+make_interval(secs=>60*d.attempts),error_code=p_code WHERE id=d.id;
 ELSE
  UPDATE public.notification_deliveries SET state=CASE WHEN p_result='accepted' THEN 'accepted' WHEN p_result='unknown' THEN 'unknown' ELSE 'failed' END,error_code=p_code WHERE id=d.id;
 END IF;
 IF p_result='gone' THEN UPDATE public.push_devices SET active=false WHERE id=d.device_id; END IF;
 SELECT item_id INTO source_id FROM public.notification_rounds WHERE id=d.round_id;
 IF source_id IS NOT NULL THEN
  -- Serialize final state reconciliation without locking another delivery.
  PERFORM 1 FROM public.notification_items WHERE id=source_id FOR UPDATE;
  UPDATE public.notification_items i SET state='sent' WHERE i.id=source_id AND i.state='sending' AND NOT EXISTS(
   SELECT 1 FROM public.notification_deliveries other JOIN public.notification_rounds r ON r.id=other.round_id WHERE r.item_id=source_id AND other.state IN ('pending','sending'));
 END IF;
END; $$;

REVOKE ALL ON FUNCTION public.notification_account_active(uuid),public.notification_admin_role(uuid),public.notification_sender_active(uuid),
 public.notification_item_eligible(uuid,uuid,timestamptz),public.pause_announcement_queue(),public.enqueue_notification_items(),public.claim_notification_type(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_notification_items(),public.claim_notification_type(text) TO service_role;
REVOKE ALL ON FUNCTION public.notification_item_manager(uuid),public.notification_item_reader(uuid),public.set_notification_preference(text,uuid,boolean),
 public.save_notification_item(uuid,text,uuid,text,text,text,timestamptz,integer,date,text),public.control_notification_item(uuid,text),
 public.notification_audience_preview(text,uuid,text),public.notification_management(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.notification_item_manager(uuid),public.notification_item_reader(uuid),public.set_notification_preference(text,uuid,boolean),
 public.save_notification_item(uuid,text,uuid,text,text,text,timestamptz,integer,date,text),public.control_notification_item(uuid,text),
 public.notification_audience_preview(text,uuid,text),public.notification_management(text,uuid) TO authenticated;
COMMIT;
