-- Apply AFTER add_notification_types.sql. Preserve existing consent and archive free-form personal schedules.
BEGIN;
UPDATE public.notification_items SET state='paused',updated_at=clock_timestamp() WHERE kind='personal' AND state IN ('scheduled','sending');
CREATE TABLE public.checklist_alarm_settings(
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
 start_time text NOT NULL CHECK(start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 interval_hours integer NOT NULL CHECK(interval_hours IN (24,12,6,3,2,1)),
 enabled_items text[] NOT NULL DEFAULT '{}',item_since jsonb NOT NULL DEFAULT '{}',anchor_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,community_id),CHECK(enabled_items <@ ARRAY['통독','기도','큐티','적용']::text[])
);
CREATE TABLE public.rank_alarm_settings(
 community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
 overtaken_enabled boolean NOT NULL DEFAULT false,leader_enabled boolean NOT NULL DEFAULT false,
 overtaken_since timestamptz,leader_since timestamptz
);
CREATE TABLE public.rank_alarm_preferences(
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
 overtaken_enabled boolean NOT NULL DEFAULT false,leader_enabled boolean NOT NULL DEFAULT false,
 overtaken_since timestamptz,leader_since timestamptz,PRIMARY KEY(user_id,community_id)
);
CREATE TABLE public.rank_alarm_state(
 community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
 last_leader uuid,epoch_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.rank_alarm_pending(
 transaction_id bigint NOT NULL,community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
 before_totals jsonb NOT NULL,suppress boolean NOT NULL DEFAULT false,PRIMARY KEY(transaction_id,community_id)
);
CREATE TABLE public.engagement_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_key text NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN ('checklist_reminder','cell_overtaken','cell_leader')),
 community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
 user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,checklist_item_id uuid REFERENCES public.checklist_items(id) ON DELETE CASCADE,
 checklist_name text,victim_cell uuid,record_date date,settings_version timestamptz,
 title text NOT NULL,body text NOT NULL,occurred_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 CHECK((kind='checklist_reminder' AND user_id IS NOT NULL AND checklist_item_id IS NOT NULL AND record_date IS NOT NULL) OR
 (kind IN ('cell_overtaken','cell_leader') AND user_id IS NULL AND checklist_item_id IS NULL))
);
CREATE TABLE public.engagement_recipients(
 event_id uuid NOT NULL REFERENCES public.engagement_events(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,PRIMARY KEY(event_id,user_id)
);
ALTER TABLE public.notification_rounds ADD COLUMN engagement_id uuid REFERENCES public.engagement_events(id) ON DELETE CASCADE;
ALTER TABLE public.notification_rounds DROP CONSTRAINT notification_round_source;
ALTER TABLE public.notification_rounds ADD CONSTRAINT notification_round_source CHECK(num_nonnulls(schedule_id,item_id,engagement_id)=1);
ALTER TABLE public.notification_rounds ADD CONSTRAINT engagement_round_unique UNIQUE(engagement_id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['checklist_alarm_settings','rank_alarm_settings','rank_alarm_preferences','rank_alarm_state','rank_alarm_pending','engagement_events','engagement_recipients'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
 END LOOP;
END; $$;
GRANT SELECT ON public.checklist_alarm_settings,public.rank_alarm_settings,public.rank_alarm_preferences,public.engagement_events TO authenticated;
CREATE POLICY checklist_alarm_owner ON public.checklist_alarm_settings FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE POLICY rank_alarm_owner ON public.rank_alarm_preferences FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE POLICY rank_alarm_member ON public.rank_alarm_settings FOR SELECT TO authenticated USING(public.module_community_member(community_id));

CREATE FUNCTION public.save_checklist_alarm(p_community uuid,p_start text,p_interval integer,p_items text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous public.checklist_alarm_settings; since_map jsonb;
BEGIN
 IF NOT public.notification_account_active(auth.uid()) OR NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id=auth.uid() AND community_id=p_community) THEN RAISE EXCEPTION '공동체 소속을 확인해주세요.'; END IF;
 IF p_start IS NULL OR p_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR p_interval IS NULL OR p_interval NOT IN (24,12,6,3,2,1)
 OR p_items IS NULL OR array_position(p_items,NULL) IS NOT NULL OR NOT(p_items <@ ARRAY['통독','기도','큐티','적용']::text[])
 OR cardinality(p_items)<>(SELECT count(DISTINCT x) FROM unnest(p_items) x) THEN RAISE EXCEPTION '시작 시각·주기·항목을 확인해주세요.'; END IF;
  PERFORM 1 FROM auth.users WHERE id=auth.uid() FOR UPDATE;
 SELECT * INTO previous FROM public.checklist_alarm_settings WHERE user_id=auth.uid() AND community_id=p_community;
 IF cardinality(p_items)>0 AND NOT public.community_module_enabled(p_community,'checklist') AND NOT(p_items <@ coalesce(previous.enabled_items,'{}')) THEN RAISE EXCEPTION '체크리스트 사용이 중지되었습니다.'; END IF;
 SELECT coalesce(jsonb_object_agg(name,CASE WHEN name=ANY(previous.enabled_items) THEN previous.item_since->name ELSE to_jsonb(clock_timestamp()) END),'{}') INTO since_map FROM unnest(p_items) name;
 INSERT INTO public.checklist_alarm_settings(user_id,community_id,start_time,interval_hours,enabled_items,item_since,anchor_at)
 VALUES(auth.uid(),p_community,p_start,p_interval,p_items,since_map,
 CASE WHEN previous.start_time=p_start AND previous.interval_hours=p_interval THEN previous.anchor_at ELSE
 ((clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date+p_start::time) AT TIME ZONE 'Asia/Seoul' END)
 ON CONFLICT(user_id,community_id) DO UPDATE SET start_time=EXCLUDED.start_time,interval_hours=EXCLUDED.interval_hours,
 enabled_items=EXCLUDED.enabled_items,item_since=EXCLUDED.item_since,anchor_at=EXCLUDED.anchor_at,
 updated_at=CASE WHEN checklist_alarm_settings.start_time=p_start AND checklist_alarm_settings.interval_hours=p_interval THEN checklist_alarm_settings.updated_at ELSE clock_timestamp() END;
END; $$;
CREATE FUNCTION public.set_rank_alarm_preference(p_community uuid,p_kind text,p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.notification_account_active(auth.uid()) OR NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id=auth.uid() AND community_id=p_community) THEN RAISE EXCEPTION '공동체 소속을 확인해주세요.'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('cell_overtaken','cell_leader') OR p_enabled IS NULL THEN RAISE EXCEPTION '수신 설정을 확인해주세요.'; END IF;
 IF p_enabled AND NOT(public.community_module_enabled(p_community,'notifications') AND public.community_module_enabled(p_community,'cell') AND public.community_module_enabled(p_community,'talent')) THEN RAISE EXCEPTION '공동체 순위 알림을 사용할 수 없습니다.'; END IF;
 INSERT INTO public.rank_alarm_preferences(user_id,community_id) VALUES(auth.uid(),p_community) ON CONFLICT DO NOTHING;
 IF p_kind='cell_overtaken' THEN
  UPDATE public.rank_alarm_preferences SET overtaken_enabled=p_enabled,overtaken_since=CASE WHEN p_enabled AND NOT overtaken_enabled THEN clock_timestamp() ELSE overtaken_since END WHERE user_id=auth.uid() AND community_id=p_community;
 ELSE
  UPDATE public.rank_alarm_preferences SET leader_enabled=p_enabled,leader_since=CASE WHEN p_enabled AND NOT leader_enabled THEN clock_timestamp() ELSE leader_since END WHERE user_id=auth.uid() AND community_id=p_community;
 END IF;
END; $$;
CREATE FUNCTION public.save_rank_alarm_settings(p_community uuid,p_overtaken boolean,p_leader boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.module_community_admin(p_community) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
 IF p_overtaken IS NULL OR p_leader IS NULL THEN RAISE EXCEPTION '설정을 확인해주세요.'; END IF;
 IF (p_overtaken OR p_leader) AND NOT(public.community_module_enabled(p_community,'notifications') AND public.community_module_enabled(p_community,'cell') AND public.community_module_enabled(p_community,'talent')) THEN RAISE EXCEPTION '알림·셀·달란트 기능을 켜주세요.'; END IF;
 INSERT INTO public.rank_alarm_settings(community_id,overtaken_enabled,leader_enabled,overtaken_since,leader_since)
 VALUES(p_community,p_overtaken,p_leader,CASE WHEN p_overtaken THEN clock_timestamp() END,CASE WHEN p_leader THEN clock_timestamp() END)
 ON CONFLICT(community_id) DO UPDATE SET overtaken_enabled=p_overtaken,leader_enabled=p_leader,
 overtaken_since=CASE WHEN p_overtaken AND NOT rank_alarm_settings.overtaken_enabled THEN clock_timestamp() ELSE rank_alarm_settings.overtaken_since END,
 leader_since=CASE WHEN p_leader AND NOT rank_alarm_settings.leader_enabled THEN clock_timestamp() ELSE rank_alarm_settings.leader_since END;
END; $$;
CREATE FUNCTION public.engagement_eligible(p_event uuid,p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.notification_account_active(p_user) AND EXISTS(SELECT 1 FROM public.engagement_events e
 JOIN public.community_memberships m ON m.community_id=e.community_id AND m.user_id=p_user
 WHERE e.id=p_event AND e.expires_at>now() AND (
 (e.kind='checklist_reminder' AND e.user_id=p_user AND e.record_date=(now() AT TIME ZONE 'Asia/Seoul')::date
 AND public.community_module_enabled(e.community_id,'checklist')
 AND EXISTS(SELECT 1 FROM public.checklist_alarm_settings s WHERE s.user_id=p_user AND s.community_id=e.community_id AND s.updated_at=e.settings_version AND e.checklist_name=ANY(s.enabled_items) AND (s.item_since->>e.checklist_name)::timestamptz<=e.occurred_at)
 AND EXISTS(SELECT 1 FROM public.checklist_items i WHERE i.id=e.checklist_item_id AND i.user_id=p_user AND i.community_id=e.community_id
 AND i.type='SYSTEM' AND i.name=e.checklist_name AND i.is_active AND i.deleted_at IS NULL AND (i.created_at AT TIME ZONE 'Asia/Seoul')::date<=e.record_date)
 AND NOT EXISTS(SELECT 1 FROM public.checklist_records r WHERE r.user_id=p_user AND r.checklist_item_id=e.checklist_item_id AND r.record_date=e.record_date AND r.completed AND r.deleted_at IS NULL)) OR
 (e.kind IN ('cell_overtaken','cell_leader') AND public.community_module_enabled(e.community_id,'notifications') AND public.community_module_enabled(e.community_id,'cell') AND public.community_module_enabled(e.community_id,'talent')
 AND EXISTS(SELECT 1 FROM public.engagement_recipients er WHERE er.event_id=e.id AND er.user_id=p_user)
 AND EXISTS(SELECT 1 FROM public.rank_alarm_state rs WHERE rs.community_id=e.community_id AND rs.epoch_at<=e.occurred_at)
 AND EXISTS(SELECT 1 FROM public.rank_alarm_settings cs JOIN public.rank_alarm_preferences p ON p.community_id=cs.community_id AND p.user_id=p_user
 WHERE cs.community_id=e.community_id AND CASE WHEN e.kind='cell_overtaken' THEN
 cs.overtaken_enabled AND cs.overtaken_since<=e.occurred_at AND p.overtaken_enabled AND p.overtaken_since<=e.occurred_at AND m.cell_id=e.victim_cell
 ELSE cs.leader_enabled AND cs.leader_since<=e.occurred_at AND p.leader_enabled AND p.leader_since<=e.occurred_at END))));
$$;
CREATE FUNCTION public.engagement_reader(p_event uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.engagement_events e WHERE e.id=p_event AND (
 (e.kind='checklist_reminder' AND e.user_id=auth.uid() AND public.module_community_member(e.community_id)) OR
 (e.kind<>'checklist_reminder' AND public.module_community_member(e.community_id) AND EXISTS(SELECT 1 FROM public.engagement_recipients WHERE event_id=e.id AND user_id=auth.uid()))));
$$;
CREATE POLICY engagement_event_reader ON public.engagement_events FOR SELECT TO authenticated USING(public.engagement_reader(id));
CREATE FUNCTION public.enqueue_engagement_event(p_event uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.engagement_events; rid uuid;
BEGIN
 SELECT * INTO e FROM public.engagement_events WHERE id=p_event;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO public.notification_rounds(engagement_id,scheduled_at,expires_at,message) VALUES(e.id,e.occurred_at,e.expires_at,jsonb_build_object('title',e.title,'body',e.body))
 ON CONFLICT(engagement_id) DO NOTHING RETURNING id INTO rid;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO public.notification_deliveries(round_id,device_id,user_id)
 SELECT rid,d.id,d.user_id FROM public.push_devices d WHERE d.active AND public.engagement_eligible(e.id,d.user_id);
END; $$;
CREATE FUNCTION public.enqueue_checklist_alarms() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.checklist_alarm_settings; slot integer; due timestamptz; target record; eid uuid; n integer:=0;
 today date:=(now() AT TIME ZONE 'Asia/Seoul')::date; phrases jsonb:='{
 "통독":["스크롤은 여기까지! 오늘의 말씀도 한 장 넘겨볼까요? 📖","말씀 한 장, 오늘의 통독 체크가 기다리고 있어요! 📚","오늘도 말씀과 한 걸음! 통독하러 가볼까요? 🔥"],
 "기도":["무릎 출근 시간입니다. 오늘의 기도, 아직 체크 전이에요 🙏","하나님께 안부 인사 드릴 시간! 함께 기도해요 💌","잠깐 멈추고 마음을 모아요. 오늘의 기도가 기다립니다 🌿"],
 "큐티":["오늘 마음에 남길 말씀 한 줄, 찾아볼까요? ☀️","큐티 한 번으로 마음 새로고침! 오늘의 묵상을 만나봐요 🌱","나를 위한 말씀 시간, 큐티 체크가 기다리고 있어요 ✨"],
 "적용":["오늘의 작은 실천 하나! 적용 체크가 기다리고 있어요 🔥","말씀을 오늘의 행동으로! 작은 적용부터 시작해요 👣","배운 마음을 실천할 차례! 오늘의 적용을 남겨봐요 🌷"]}';
BEGIN
 IF NOT pg_try_advisory_xact_lock(724019228) THEN RETURN 0; END IF;
 DELETE FROM public.engagement_events WHERE occurred_at<now()-interval '30 days';
 FOR s IN SELECT * FROM public.checklist_alarm_settings WHERE cardinality(enabled_items)>0 LOOP
  FOR slot IN 0..(24/s.interval_hours-1) LOOP
   due:=(today+s.start_time::time+make_interval(hours=>slot*s.interval_hours)) AT TIME ZONE 'Asia/Seoul';
   IF due>now() THEN due:=due-interval '1 day'; END IF;
   IF (due AT TIME ZONE 'Asia/Seoul')::date<>today OR due<now()-interval '15 minutes' OR due<s.updated_at OR due<s.anchor_at THEN CONTINUE; END IF;
   FOR target IN SELECT DISTINCT ON(i.name) i.id,i.name FROM public.checklist_items i WHERE i.user_id=s.user_id AND i.community_id=s.community_id
    AND i.type='SYSTEM' AND i.name=ANY(s.enabled_items) AND i.is_active AND i.deleted_at IS NULL ORDER BY i.name,i.created_at,i.id LOOP
    INSERT INTO public.engagement_events(event_key,kind,community_id,user_id,checklist_item_id,checklist_name,record_date,settings_version,title,body,occurred_at,expires_at)
    VALUES('checklist:'||s.user_id||':'||s.community_id||':'||target.name||':'||due,'checklist_reminder',s.community_id,s.user_id,target.id,target.name,today,s.updated_at,
     target.name||' 체크가 기다려요!',phrases->target.name->>((extract(epoch FROM due)::bigint/(s.interval_hours*3600))%3)::integer,
     due,least(due+interval '15 minutes',(today+1)::timestamp AT TIME ZONE 'Asia/Seoul')) ON CONFLICT(event_key) DO NOTHING RETURNING id INTO eid;
    IF FOUND THEN PERFORM public.enqueue_engagement_event(eid); n:=n+1; END IF;
   END LOOP;
  END LOOP;
 END LOOP;
 RETURN n;
END; $$;

CREATE FUNCTION public.rank_alarm_totals(p_community uuid) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',cell_id,'name',cell_name,'total',total_talent) ORDER BY cell_id),'[]') FROM (
  SELECT c.id AS cell_id,c.name AS cell_name,coalesce(sum(t.amount),0)::bigint AS total_talent FROM public.cells c
  LEFT JOIN public.community_memberships m ON m.cell_id=c.id AND m.community_id=c.community_id
  LEFT JOIN public.talent_transactions t ON t.user_id=m.user_id AND t.community_id=c.community_id AND t.deleted_at IS NULL
  WHERE c.community_id=p_community GROUP BY c.id,c.name
 ) totals;
$$;
CREATE FUNCTION public.rank_alarm_leader(p_totals jsonb) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN count(*)=1 THEN min(v->>'id')::uuid END FROM jsonb_array_elements(p_totals) v
 WHERE (v->>'total')::bigint=(SELECT max((x->>'total')::bigint) FROM jsonb_array_elements(p_totals) x);
$$;
CREATE FUNCTION public.mark_rank_alarm_change(p_community uuid,p_suppress boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE totals jsonb;
BEGIN
 IF p_community IS NULL OR NOT EXISTS(SELECT 1 FROM public.communities WHERE id=p_community) THEN RETURN; END IF;
 -- Serialize before the monetary mutation. No upgrade of the existing community shared locks is needed.
 PERFORM pg_advisory_xact_lock(hashtextextended('faithlog-rank:'||p_community,0));
 IF EXISTS(SELECT 1 FROM public.rank_alarm_pending WHERE transaction_id=txid_current() AND community_id=p_community) THEN
  IF p_suppress THEN UPDATE public.rank_alarm_pending SET suppress=true WHERE transaction_id=txid_current() AND community_id=p_community; END IF;
  RETURN;
 END IF;
 totals:=public.rank_alarm_totals(p_community);
 INSERT INTO public.rank_alarm_state(community_id,last_leader) VALUES(p_community,public.rank_alarm_leader(totals)) ON CONFLICT DO NOTHING;
 INSERT INTO public.rank_alarm_pending(transaction_id,community_id,before_totals,suppress) VALUES(txid_current(),p_community,totals,p_suppress);
END; $$;
CREATE FUNCTION public.finish_rank_alarm_change(p_community uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pending public.rank_alarm_pending; current_totals jsonb; old_leader uuid; new_leader uuid; settings public.rank_alarm_settings;
 victim jsonb; rivals text; current_rank integer; eid uuid; occurred timestamptz:=clock_timestamp();
BEGIN
 DELETE FROM public.rank_alarm_pending WHERE transaction_id=txid_current() AND community_id=p_community RETURNING * INTO pending;
 IF NOT FOUND THEN RETURN; END IF;
 current_totals:=public.rank_alarm_totals(p_community);
 new_leader:=public.rank_alarm_leader(current_totals);
 SELECT last_leader INTO old_leader FROM public.rank_alarm_state WHERE community_id=p_community;
 IF pending.suppress THEN
  UPDATE public.rank_alarm_state SET last_leader=new_leader,epoch_at=occurred WHERE community_id=p_community;
  RETURN;
 END IF;
 UPDATE public.rank_alarm_state SET last_leader=coalesce(new_leader,last_leader) WHERE community_id=p_community;
 IF NOT(public.community_module_enabled(p_community,'notifications') AND public.community_module_enabled(p_community,'cell') AND public.community_module_enabled(p_community,'talent')) THEN RETURN; END IF;
 SELECT * INTO settings FROM public.rank_alarm_settings WHERE community_id=p_community;
 IF settings.overtaken_enabled THEN
  FOR victim IN SELECT value FROM jsonb_array_elements(current_totals) LOOP
   SELECT string_agg(new_rival->>'name',', ' ORDER BY new_rival->>'name') INTO rivals
   FROM jsonb_array_elements(current_totals) new_rival
   JOIN jsonb_array_elements(pending.before_totals) old_rival ON old_rival->>'id'=new_rival->>'id'
   JOIN jsonb_array_elements(pending.before_totals) old_victim ON old_victim->>'id'=victim->>'id'
   WHERE new_rival->>'id'<>victim->>'id' AND (old_rival->>'total')::bigint<=(old_victim->>'total')::bigint
    AND (new_rival->>'total')::bigint>(victim->>'total')::bigint;
   IF rivals IS NULL THEN CONTINUE; END IF;
   SELECT 1+count(*) INTO current_rank FROM jsonb_array_elements(current_totals) x WHERE (x->>'total')::bigint>(victim->>'total')::bigint;
   INSERT INTO public.engagement_events(event_key,kind,community_id,victim_cell,title,body,occurred_at,expires_at)
   VALUES('rank:'||txid_current()||':'||p_community||':overtaken:'||(victim->>'id'),'cell_overtaken',p_community,(victim->>'id')::uuid,
    victim->>'name'||' 추월 소식 🔥',left(rivals,80)||' 셀이 앞서갔어요! 조금 전 '||current_rank||'위. 다시 달려볼까요?',occurred,occurred+interval '15 minutes')
   ON CONFLICT(event_key) DO NOTHING RETURNING id INTO eid;
   IF FOUND THEN
    INSERT INTO public.engagement_recipients(event_id,user_id) SELECT eid,m.user_id FROM public.community_memberships m
     JOIN public.rank_alarm_preferences p ON p.user_id=m.user_id AND p.community_id=m.community_id
     WHERE m.community_id=p_community AND m.cell_id=(victim->>'id')::uuid AND p.overtaken_enabled;
    PERFORM public.enqueue_engagement_event(eid);
   END IF;
  END LOOP;
 END IF;
 IF settings.leader_enabled AND new_leader IS NOT NULL AND old_leader IS NOT NULL AND new_leader<>old_leader THEN
  INSERT INTO public.engagement_events(event_key,kind,community_id,title,body,occurred_at,expires_at)
  VALUES('rank:'||txid_current()||':'||p_community||':leader','cell_leader',p_community,'새로운 선두 등장! 👑',
   (SELECT value->>'name' FROM jsonb_array_elements(current_totals) WHERE value->>'id'=new_leader::text)||' 셀이 조금 전 공동체 1위에 올랐어요!',occurred,occurred+interval '15 minutes')
  ON CONFLICT(event_key) DO NOTHING RETURNING id INTO eid;
  IF FOUND THEN
   INSERT INTO public.engagement_recipients(event_id,user_id) SELECT eid,m.user_id FROM public.community_memberships m
    JOIN public.rank_alarm_preferences p ON p.user_id=m.user_id AND p.community_id=m.community_id
    WHERE m.community_id=p_community AND p.leader_enabled;
   PERFORM public.enqueue_engagement_event(eid);
  END IF;
 END IF;
END; $$;
CREATE FUNCTION public.track_rank_alarm_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_community uuid; new_community uuid; suppressed boolean:=TG_TABLE_NAME<>'talent_transactions';
BEGIN
 IF TG_TABLE_NAME IN ('communities','community_modules') THEN
  IF TG_TABLE_NAME='communities' THEN old_community:=OLD.id; new_community:=NEW.id;
  ELSE
   IF ('notifications'=ANY(OLD.enabled_modules)) IS NOT DISTINCT FROM ('notifications'=ANY(NEW.enabled_modules))
    AND ('cell'=ANY(OLD.enabled_modules)) IS NOT DISTINCT FROM ('cell'=ANY(NEW.enabled_modules))
    AND ('talent'=ANY(OLD.enabled_modules)) IS NOT DISTINCT FROM ('talent'=ANY(NEW.enabled_modules)) THEN RETURN NEW; END IF;
   old_community:=OLD.community_id; new_community:=NEW.community_id;
  END IF;
 ELSE
  IF TG_OP<>'INSERT' THEN old_community:=OLD.community_id; END IF;
  IF TG_OP<>'DELETE' THEN new_community:=NEW.community_id; END IF;
  IF TG_TABLE_NAME='community_memberships' THEN
   IF TG_OP='UPDATE' AND OLD.community_id IS NOT DISTINCT FROM NEW.community_id AND OLD.cell_id IS NOT DISTINCT FROM NEW.cell_id THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME='talent_transactions' THEN
   suppressed:=TG_OP='DELETE' OR (TG_OP='UPDATE' AND OLD.deleted_at IS DISTINCT FROM NEW.deleted_at);
  END IF;
 END IF;
 -- Stable lock order also covers administrative moves between communities.
 IF old_community IS NOT NULL AND new_community IS NOT NULL AND old_community>new_community THEN
  PERFORM public.mark_rank_alarm_change(new_community,suppressed); PERFORM public.mark_rank_alarm_change(old_community,suppressed);
 ELSE
  PERFORM public.mark_rank_alarm_change(old_community,suppressed);
  IF new_community IS DISTINCT FROM old_community THEN PERFORM public.mark_rank_alarm_change(new_community,suppressed); END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION public.flush_rank_alarm_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='communities' THEN PERFORM public.finish_rank_alarm_change(NEW.id);
 ELSE
  IF TG_OP<>'INSERT' THEN PERFORM public.finish_rank_alarm_change(OLD.community_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM public.finish_rank_alarm_change(NEW.community_id); END IF;
 END IF;
 RETURN NULL;
END; $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['talent_transactions','community_memberships','cells'] LOOP
  EXECUTE format('CREATE TRIGGER rank_alarm_before BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.track_rank_alarm_change()',t);
  EXECUTE format('CREATE CONSTRAINT TRIGGER rank_alarm_after AFTER INSERT OR UPDATE OR DELETE ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.flush_rank_alarm_change()',t);
 END LOOP;
END; $$;
CREATE TRIGGER rank_alarm_before BEFORE UPDATE OF talent_start_date ON public.communities FOR EACH ROW EXECUTE FUNCTION public.track_rank_alarm_change();
CREATE CONSTRAINT TRIGGER rank_alarm_after AFTER UPDATE ON public.communities DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.flush_rank_alarm_change();
CREATE TRIGGER rank_alarm_before BEFORE UPDATE ON public.community_modules FOR EACH ROW EXECUTE FUNCTION public.track_rank_alarm_change();
CREATE CONSTRAINT TRIGGER rank_alarm_after AFTER UPDATE ON public.community_modules DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.flush_rank_alarm_change();
INSERT INTO public.rank_alarm_state(community_id,last_leader) SELECT id,public.rank_alarm_leader(public.rank_alarm_totals(id)) FROM public.communities;

ALTER FUNCTION public.claim_notification_type(text) RENAME TO claim_standard_notification_type;
CREATE FUNCTION public.claim_notification_type(p_kind text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; e public.engagement_events; dev public.push_devices; token uuid:=gen_random_uuid(); result jsonb;
BEGIN
 IF p_kind IS NULL OR p_kind IN ('checklist_reminder','cell_overtaken','cell_leader','cell_competition') THEN
  FOR d IN SELECT delivery.* FROM public.notification_deliveries delivery JOIN public.notification_rounds round ON round.id=delivery.round_id
   JOIN public.engagement_events event ON event.id=round.engagement_id
   WHERE delivery.state='pending' AND delivery.next_attempt_at<=now() AND
    (p_kind IS NULL OR event.kind=p_kind OR (p_kind='cell_competition' AND event.kind IN ('cell_overtaken','cell_leader')))
   ORDER BY delivery.next_attempt_at LIMIT 100 FOR UPDATE OF delivery SKIP LOCKED LOOP
   SELECT * INTO e FROM public.engagement_events WHERE id=(SELECT engagement_id FROM public.notification_rounds WHERE id=d.round_id);
   IF e.expires_at<=now() THEN UPDATE public.notification_deliveries SET state='expired' WHERE id=d.id; CONTINUE; END IF;
   SELECT * INTO dev FROM public.push_devices WHERE id=d.device_id;
   IF dev.id IS NULL OR NOT dev.active OR dev.user_id<>d.user_id OR NOT public.engagement_eligible(e.id,d.user_id) THEN
    UPDATE public.notification_deliveries SET state='skipped' WHERE id=d.id; CONTINUE;
   END IF;
   UPDATE public.notification_deliveries SET state='sending',attempts=attempts+1,claimed_at=now(),claim_token=token WHERE id=d.id;
   RETURN jsonb_build_object('id',d.id,'token',token,'device_id',dev.id,'endpoint',dev.endpoint,'keys',dev.keys,'title',e.title,'body',e.body,
    'event',e.id,'kind',e.kind,'round',d.round_id,'expires_at',e.expires_at);
  END LOOP;
  IF p_kind IS NOT NULL THEN RETURN NULL; END IF;
 END IF;
 RETURN public.claim_standard_notification_type(p_kind);
END; $$;
-- The legacy worker must never interpret an engagement round as an announcement round.

CREATE OR REPLACE FUNCTION public.claim_standard_notification_type(p_kind text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; r public.notification_rounds; s public.notification_schedules; n public.notification_items; dev public.push_devices;
 token uuid:=gen_random_uuid(); valid boolean; label text;
BEGIN
 FOR d IN SELECT delivery.* FROM public.notification_deliveries delivery JOIN public.notification_rounds round ON round.id=delivery.round_id
 LEFT JOIN public.notification_items source ON source.id=round.item_id
 WHERE round.engagement_id IS NULL AND delivery.state='pending' AND delivery.next_attempt_at<=now() AND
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

ALTER FUNCTION public.save_notification_item(uuid,text,uuid,text,text,text,timestamptz,integer,date,text) RENAME TO save_standard_notification_item;
CREATE FUNCTION public.save_notification_item(p_id uuid,p_kind text,p_community uuid,p_title text,p_body text,p_audience text,
 p_when timestamptz,p_repeat integer,p_end date,p_mode text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_kind='personal' THEN RAISE EXCEPTION '개인 알림은 체크리스트 알림 설정에서 변경해주세요.'; END IF;
 RETURN public.save_standard_notification_item(p_id,p_kind,p_community,p_title,p_body,p_audience,p_when,p_repeat,p_end,p_mode);
END; $$;
ALTER FUNCTION public.control_notification_item(uuid,text) RENAME TO control_standard_notification_item;
CREATE FUNCTION public.control_notification_item(p_id uuid,p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.notification_item_manager(p_id) THEN RAISE EXCEPTION '접근 권한이 없습니다.'; END IF;
 IF p_action='resume' AND EXISTS(SELECT 1 FROM public.notification_items WHERE id=p_id AND kind='personal') THEN
  RAISE EXCEPTION '개인 알림은 체크리스트 알림 설정에서 변경해주세요.';
 END IF;
 PERFORM public.control_standard_notification_item(p_id,p_action);
END; $$;
REVOKE ALL ON FUNCTION public.save_standard_notification_item(uuid,text,uuid,text,text,text,timestamptz,integer,date,text),
 public.control_standard_notification_item(uuid,text),public.claim_standard_notification_type(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.save_checklist_alarm(uuid,text,integer,text[]),public.set_rank_alarm_preference(uuid,text,boolean),
 public.save_rank_alarm_settings(uuid,boolean,boolean),public.engagement_reader(uuid),
 public.save_notification_item(uuid,text,uuid,text,text,text,timestamptz,integer,date,text),public.control_notification_item(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_checklist_alarm(uuid,text,integer,text[]),public.set_rank_alarm_preference(uuid,text,boolean),
 public.save_rank_alarm_settings(uuid,boolean,boolean),public.engagement_reader(uuid),
 public.save_notification_item(uuid,text,uuid,text,text,text,timestamptz,integer,date,text),public.control_notification_item(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.engagement_eligible(uuid,uuid),public.enqueue_engagement_event(uuid),public.enqueue_checklist_alarms(),
 public.rank_alarm_totals(uuid),public.rank_alarm_leader(jsonb),public.mark_rank_alarm_change(uuid,boolean),public.finish_rank_alarm_change(uuid),
 public.track_rank_alarm_change(),public.flush_rank_alarm_change(),public.claim_notification_type(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_checklist_alarms(),public.claim_notification_type(text) TO service_role;
COMMIT;
