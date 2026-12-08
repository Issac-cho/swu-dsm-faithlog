-- Apply after add_prayer_module.sql. Existing communities remain opted out.
BEGIN;
ALTER TABLE public.community_modules DROP CONSTRAINT IF EXISTS community_modules_enabled_modules_check;
ALTER TABLE public.community_modules ADD CONSTRAINT community_modules_enabled_modules_check
 CHECK (enabled_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer','notifications']::text[]);
CREATE OR REPLACE FUNCTION public.set_community_modules(p_community_id uuid, p_modules text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text[];
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF p_modules IS NULL OR array_position(p_modules,NULL) IS NOT NULL
    OR NOT (p_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer','notifications']::text[])
    OR cardinality(p_modules) <> (SELECT count(DISTINCT x) FROM unnest(p_modules) x)
    OR (('talent' = ANY(p_modules) OR 'prayer' = ANY(p_modules)) AND NOT ('checklist' = ANY(p_modules))) THEN
    RAISE EXCEPTION '유효하지 않은 기능 조합입니다.';
  END IF;
  -- Same community lock as checklist writes, reward claims, and membership initialization.
  PERFORM 1 FROM public.communities WHERE id = p_community_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '공동체를 찾을 수 없습니다.'; END IF;
  SELECT enabled_modules INTO previous FROM public.community_modules WHERE community_id = p_community_id;
  previous := COALESCE(previous,'{}');
  INSERT INTO public.community_modules(community_id,enabled_modules,talent_enabled_at)
  VALUES (p_community_id,p_modules,CASE WHEN 'talent' = ANY(p_modules) THEN now() END)
  ON CONFLICT (community_id) DO UPDATE SET enabled_modules = EXCLUDED.enabled_modules,
    talent_enabled_at = CASE WHEN 'talent' = ANY(p_modules) AND NOT ('talent' = ANY(previous))
      THEN now() ELSE public.community_modules.talent_enabled_at END, updated_at = now();
  IF 'checklist' = ANY(p_modules) AND NOT ('checklist' = ANY(previous)) THEN
    PERFORM public.seed_module_checklist(p_community_id);
  END IF;
  IF 'talent' = ANY(p_modules) AND NOT ('talent' = ANY(previous)) THEN
    PERFORM public.seed_module_talent(p_community_id);
  END IF;
END;
$$;


CREATE TABLE public.push_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 device_key text NOT NULL UNIQUE, endpoint text NOT NULL UNIQUE, keys jsonb NOT NULL,
 active boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now(), test_after timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.notification_preferences (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
 kind text NOT NULL DEFAULT 'community_prayer' CHECK(kind='community_prayer'), enabled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(user_id,community_id,kind)
);
CREATE TABLE public.notification_schedules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), community_id uuid NOT NULL UNIQUE REFERENCES public.communities(id) ON DELETE CASCADE,
 kind text NOT NULL DEFAULT 'community_prayer' CHECK(kind='community_prayer'),
 campaign_id uuid REFERENCES public.prayer_campaigns(id) ON DELETE CASCADE,
 CHECK(kind<>'community_prayer' OR campaign_id IS NOT NULL),
 times text[] NOT NULL, messages jsonb NOT NULL, enabled boolean NOT NULL DEFAULT false,
 cursor bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.notification_rounds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), schedule_id uuid NOT NULL REFERENCES public.notification_schedules(id) ON DELETE CASCADE,
 scheduled_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, message jsonb NOT NULL,
 UNIQUE(schedule_id,scheduled_at)
);
CREATE TABLE public.notification_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), round_id uuid NOT NULL REFERENCES public.notification_rounds(id) ON DELETE CASCADE,
 device_id uuid REFERENCES public.push_devices(id) ON DELETE SET NULL,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','skipped','failed','expired','unknown')),
 attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
 claimed_at timestamptz, claim_token uuid, error_code text,
 UNIQUE(round_id,device_id)
);
CREATE INDEX ON public.notification_deliveries(next_attempt_at) WHERE state='pending';
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_devices,public.notification_preferences,public.notification_schedules,public.notification_rounds,public.notification_deliveries FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.push_devices,public.notification_preferences,public.notification_schedules,public.notification_rounds,public.notification_deliveries TO service_role;
GRANT SELECT ON public.notification_preferences,public.notification_schedules TO authenticated;
CREATE POLICY preference_owner ON public.notification_preferences FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE POLICY schedule_admin ON public.notification_schedules FOR SELECT TO authenticated USING(public.module_community_admin(community_id));

CREATE FUNCTION public.save_notification_preference(p_community uuid,p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR p_enabled IS NULL OR NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=p_community AND user_id=auth.uid()) THEN
  RAISE EXCEPTION '공동체 소속을 확인해주세요.';
 END IF;
 IF p_enabled AND NOT public.community_module_enabled(p_community,'notifications') THEN RAISE EXCEPTION '공동체에서 알림 사용을 중지했습니다.'; END IF;
 INSERT INTO public.notification_preferences(user_id,community_id,enabled) VALUES(auth.uid(),p_community,p_enabled)
 ON CONFLICT(user_id,community_id,kind) DO UPDATE SET enabled=EXCLUDED.enabled;
END; $$;

CREATE FUNCTION public.save_prayer_notification(p_community uuid,p_campaign uuid,p_times text[],p_messages jsonb,p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.module_community_admin(p_community) OR NOT public.community_module_enabled(p_community,'notifications') THEN
  RAISE EXCEPTION '관리자 권한 또는 알림 모듈을 확인해주세요.';
 END IF;
 IF NOT public.community_module_enabled(p_community,'prayer') OR NOT public.community_module_enabled(p_community,'checklist') THEN
  RAISE EXCEPTION '일천번제와 체크리스트를 켜주세요.';
 END IF;
 IF p_enabled IS NULL OR p_times IS NULL OR cardinality(p_times) NOT BETWEEN 1 AND 3
  OR EXISTS(SELECT 1 FROM unnest(p_times) t WHERE t IS NULL OR t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  OR (SELECT count(DISTINCT t) FROM unnest(p_times) t)<>cardinality(p_times)
  OR p_messages IS NULL OR jsonb_typeof(p_messages)<>'array' THEN RAISE EXCEPTION '알림 입력을 확인해주세요.'; END IF;
 IF jsonb_array_length(p_messages) NOT BETWEEN 1 AND 30 OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_messages) m WHERE jsonb_typeof(m)<>'object'
   OR jsonb_typeof(m->'title') IS DISTINCT FROM 'string' OR jsonb_typeof(m->'body') IS DISTINCT FROM 'string'
   OR length(btrim(m->>'title')) NOT BETWEEN 1 AND 400 OR length(btrim(m->>'body')) NOT BETWEEN 1 AND 1600
 ) OR (SELECT count(DISTINCT jsonb_build_array(btrim(m->>'title'),btrim(m->>'body'))) FROM jsonb_array_elements(p_messages) m)<>jsonb_array_length(p_messages)
 THEN RAISE EXCEPTION '문구를 확인해주세요. 중복 문구는 사용할 수 없습니다.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.prayer_campaigns WHERE id=p_campaign AND community_id=p_community) THEN RAISE EXCEPTION '해당 공동체의 차수가 아닙니다.'; END IF;
 INSERT INTO public.notification_schedules(community_id,campaign_id,times,messages,enabled)
 VALUES(p_community,p_campaign,ARRAY(SELECT t FROM unnest(p_times) t ORDER BY t),p_messages,p_enabled)
 ON CONFLICT(community_id) DO UPDATE SET campaign_id=EXCLUDED.campaign_id,times=EXCLUDED.times,messages=EXCLUDED.messages,
 enabled=EXCLUDED.enabled,updated_at=clock_timestamp();
END; $$;

-- Central server-side eligibility check, reused immediately before every attempt.
CREATE FUNCTION public.prayer_notification_eligible(p_schedule uuid,p_user uuid,p_date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.notification_schedules s JOIN public.prayer_campaigns c ON c.id=s.campaign_id
 JOIN public.notification_preferences p ON p.community_id=s.community_id AND p.user_id=p_user AND p.kind=s.kind AND p.enabled
 JOIN public.community_memberships m ON m.community_id=s.community_id AND m.user_id=p_user
 WHERE s.id=p_schedule AND s.enabled AND p_date BETWEEN c.start_date AND c.end_date
 AND public.community_module_enabled(s.community_id,'notifications') AND public.community_module_enabled(s.community_id,'prayer')
 AND public.community_module_enabled(s.community_id,'checklist')
 AND NOT EXISTS(SELECT 1 FROM public.checklist_records r JOIN public.checklist_items i ON i.id=r.checklist_item_id
 WHERE i.community_id=s.community_id AND i.user_id=p_user AND i.type='SYSTEM' AND i.name='기도' AND i.is_active AND i.deleted_at IS NULL
 AND r.user_id=p_user AND r.record_date=p_date AND r.completed AND r.deleted_at IS NULL));
$$;

-- Advancing this barrier prevents paused/edited schedules from catching up on past slots.
CREATE FUNCTION public.pause_notification_queue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.enabled_modules IS DISTINCT FROM OLD.enabled_modules THEN
  UPDATE public.notification_schedules SET updated_at=clock_timestamp() WHERE community_id=NEW.community_id;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER notification_module_barrier AFTER UPDATE ON public.community_modules FOR EACH ROW EXECUTE FUNCTION public.pause_notification_queue();

CREATE FUNCTION public.enqueue_prayer_notifications() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s record; slot text; due timestamptz; rid uuid; n integer:=0; chosen jsonb; advance integer; today date:=(now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
 IF NOT pg_try_advisory_xact_lock(724019226) THEN RETURN 0; END IF;
 DELETE FROM public.notification_rounds WHERE scheduled_at<now()-interval '30 days';
 UPDATE public.notification_deliveries SET state='unknown',error_code='worker_interrupted' WHERE state='sending' AND claimed_at<now()-interval '2 minutes';
 UPDATE public.notification_deliveries d SET state='expired' FROM public.notification_rounds r WHERE d.round_id=r.id AND d.state='pending' AND r.expires_at<=now();
 FOR s IN SELECT ns.*,cm.updated_at AS module_updated FROM public.notification_schedules ns
  JOIN public.community_modules cm ON cm.community_id=ns.community_id WHERE ns.enabled AND ns.kind='community_prayer' FOR UPDATE OF ns LOOP
  FOREACH slot IN ARRAY s.times LOOP
   due := (today+slot::time) AT TIME ZONE 'Asia/Seoul';
   IF due>now() OR due<now()-interval '15 minutes' OR due<s.updated_at OR due<s.module_updated THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM public.notification_rounds WHERE schedule_id=s.id AND scheduled_at=due) THEN CONTINUE; END IF;
   advance:=1;
   chosen:=s.messages->(s.cursor%jsonb_array_length(s.messages))::integer;
   IF jsonb_array_length(s.messages)>1 AND chosen=(SELECT r.message FROM public.notification_rounds r WHERE r.schedule_id=s.id
    AND EXISTS(SELECT 1 FROM public.notification_deliveries d WHERE d.round_id=r.id) ORDER BY r.scheduled_at DESC LIMIT 1) THEN
    chosen:=s.messages->((s.cursor+1)%jsonb_array_length(s.messages))::integer;
    advance:=2;
   END IF;
   INSERT INTO public.notification_rounds(schedule_id,scheduled_at,expires_at,message)
   VALUES(s.id,due,least(due+interval '15 minutes',(today+1)::timestamp AT TIME ZONE 'Asia/Seoul'),chosen)
   RETURNING id INTO rid;
   INSERT INTO public.notification_deliveries(round_id,device_id,user_id)
   SELECT rid,d.id,d.user_id FROM public.push_devices d WHERE d.active AND public.prayer_notification_eligible(s.id,d.user_id,today);
   IF FOUND THEN
    UPDATE public.notification_schedules SET cursor=cursor+advance WHERE id=s.id;
    s.cursor:=s.cursor+advance;
   END IF;
   n:=n+1;
  END LOOP;
 END LOOP;
 RETURN n;
END; $$;

CREATE FUNCTION public.claim_notification_delivery()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; r record; s record; dev record; token uuid:=gen_random_uuid(); today date:=(now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
 FOR d IN SELECT * FROM public.notification_deliveries WHERE state='pending' AND next_attempt_at<=now() ORDER BY next_attempt_at LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  SELECT * INTO r FROM public.notification_rounds WHERE id=d.round_id;
  SELECT * INTO s FROM public.notification_schedules WHERE id=r.schedule_id;
  SELECT * INTO dev FROM public.push_devices WHERE id=d.device_id;
  IF r.expires_at<=now() OR (r.scheduled_at AT TIME ZONE 'Asia/Seoul')::date<>today THEN
   UPDATE public.notification_deliveries SET state='expired' WHERE id=d.id; CONTINUE;
  END IF;
  IF s.updated_at>r.scheduled_at OR NOT public.prayer_notification_eligible(s.id,d.user_id,today)
   OR dev.id IS NULL OR NOT dev.active OR dev.user_id<>d.user_id THEN
   UPDATE public.notification_deliveries SET state='skipped' WHERE id=d.id; CONTINUE;
  END IF;
  UPDATE public.notification_deliveries SET state='sending',attempts=attempts+1,claimed_at=now(),claim_token=token WHERE id=d.id;
  RETURN jsonb_build_object('id',d.id,'token',token,'device_id',dev.id,'endpoint',dev.endpoint,'keys',dev.keys,
   'title',r.message->>'title','body',r.message->>'body','campaign',s.campaign_id,'round',r.id,'expires_at',r.expires_at);
 END LOOP;
 RETURN NULL;
END; $$;

CREATE FUNCTION public.finish_notification_delivery(p_id uuid,p_token uuid,p_result text,p_code text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d record;
BEGIN
 SELECT * INTO d FROM public.notification_deliveries WHERE id=p_id AND state='sending' AND claim_token=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_result='retry' AND d.attempts<3 THEN
  UPDATE public.notification_deliveries SET state='pending',next_attempt_at=now()+make_interval(secs=>60*d.attempts),error_code=p_code WHERE id=d.id;
 ELSE
  UPDATE public.notification_deliveries SET state=CASE WHEN p_result='accepted' THEN 'accepted' WHEN p_result='unknown' THEN 'unknown' ELSE 'failed' END,error_code=p_code WHERE id=d.id;
 END IF;
 IF p_result='gone' THEN UPDATE public.push_devices SET active=false WHERE id=d.device_id; END IF;
END; $$;

CREATE FUNCTION public.notification_summary(p_community uuid)
RETURNS TABLE(scheduled_at timestamptz,accepted bigint,skipped bigint,failed bigint,pending bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.module_community_admin(p_community) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
 RETURN QUERY SELECT r.scheduled_at,count(d.id) FILTER(WHERE d.state='accepted'),count(d.id) FILTER(WHERE d.state='skipped'),
 count(d.id) FILTER(WHERE d.state IN ('failed','unknown','expired')),count(d.id) FILTER(WHERE d.state IN ('pending','sending'))
 FROM public.notification_rounds r JOIN public.notification_schedules s ON s.id=r.schedule_id
 LEFT JOIN public.notification_deliveries d ON d.round_id=r.id WHERE s.community_id=p_community
 GROUP BY r.id,r.scheduled_at ORDER BY r.scheduled_at DESC LIMIT 10;
END; $$;

REVOKE ALL ON FUNCTION public.save_notification_preference(uuid,boolean),public.save_prayer_notification(uuid,uuid,text[],jsonb,boolean),
 public.notification_summary(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_notification_preference(uuid,boolean),public.save_prayer_notification(uuid,uuid,text[],jsonb,boolean),
 public.notification_summary(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.prayer_notification_eligible(uuid,uuid,date),public.pause_notification_queue(),public.enqueue_prayer_notifications(),
 public.claim_notification_delivery(),public.finish_notification_delivery(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_prayer_notifications(),public.claim_notification_delivery(),public.finish_notification_delivery(uuid,uuid,text,text) TO service_role;
COMMIT;
