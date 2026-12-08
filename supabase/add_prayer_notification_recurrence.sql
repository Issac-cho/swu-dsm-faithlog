-- Apply AFTER add_notifications.sql. Existing manual times and messages remain unchanged until saved in the new UI.
BEGIN;
ALTER TABLE public.notification_schedules ADD COLUMN IF NOT EXISTS start_time text;
ALTER TABLE public.notification_schedules ADD COLUMN IF NOT EXISTS interval_hours integer;
ALTER TABLE public.notification_schedules ADD COLUMN IF NOT EXISTS recurrence_starts_at timestamptz;
ALTER TABLE public.notification_schedules DROP CONSTRAINT IF EXISTS prayer_notification_recurrence;
ALTER TABLE public.notification_schedules ADD CONSTRAINT prayer_notification_recurrence CHECK (
 (start_time IS NULL AND interval_hours IS NULL AND recurrence_starts_at IS NULL) OR
 (start_time IS NOT NULL AND start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND interval_hours IS NOT NULL AND interval_hours IN (24,12,6,3,2,1) AND recurrence_starts_at IS NOT NULL)
);

CREATE OR REPLACE FUNCTION public.save_prayer_notification(p_community uuid,p_campaign uuid,p_times text[],p_messages jsonb,p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.module_community_admin(p_community) OR NOT public.community_module_enabled(p_community,'notifications') THEN
  RAISE EXCEPTION '관리자 권한 또는 알림 모듈을 확인해주세요.';
 END IF;
 IF NOT public.community_module_enabled(p_community,'prayer') OR NOT public.community_module_enabled(p_community,'checklist') THEN
  RAISE EXCEPTION '일천번제와 체크리스트를 켜주세요.';
 END IF;
 IF p_enabled IS NULL OR p_times IS NULL OR cardinality(p_times) NOT BETWEEN 1 AND 24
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
 enabled=EXCLUDED.enabled,start_time=NULL,interval_hours=NULL,recurrence_starts_at=NULL,updated_at=clock_timestamp();
END; $$;

CREATE OR REPLACE FUNCTION public.save_recurring_prayer_notification(
 p_community uuid,p_campaign uuid,p_start_time text,p_interval_hours integer,p_messages jsonb,p_enabled boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE generated text[]; previous public.notification_schedules; begins date; anchor timestamptz;
BEGIN
 IF NOT public.module_community_admin(p_community) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
 IF p_start_time IS NULL OR p_start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  OR p_interval_hours IS NULL OR p_interval_hours NOT IN (24,12,6,3,2,1) THEN
  RAISE EXCEPTION '시작 시각과 알림 주기를 확인해주세요.';
 END IF;
 -- Serialize first creation as well as edits, preserving the original recurrence anchor on message-only edits.
 PERFORM 1 FROM public.communities WHERE id=p_community FOR UPDATE;
 SELECT * INTO previous FROM public.notification_schedules WHERE community_id=p_community FOR UPDATE;
 SELECT start_date INTO begins FROM public.prayer_campaigns WHERE id=p_campaign AND community_id=p_community;
 IF NOT FOUND THEN RAISE EXCEPTION '해당 공동체의 차수가 아닙니다.'; END IF;
 SELECT array_agg(t ORDER BY t) INTO generated FROM (
  SELECT to_char(date '2000-01-01' + p_start_time::time + make_interval(hours=>n*p_interval_hours),'HH24:MI') AS t
  FROM generate_series(0,24/p_interval_hours-1) n
 ) slots;
 IF previous.campaign_id=p_campaign AND previous.start_time=p_start_time AND previous.interval_hours=p_interval_hours THEN
  anchor:=previous.recurrence_starts_at;
 ELSE
  anchor:=(greatest(begins,(now() AT TIME ZONE 'Asia/Seoul')::date)+p_start_time::time) AT TIME ZONE 'Asia/Seoul';
 END IF;
 -- Shared validation, authorization and write semantics also protect old deployed clients.
 PERFORM public.save_prayer_notification(p_community,p_campaign,generated,p_messages,p_enabled);
 UPDATE public.notification_schedules SET start_time=p_start_time,interval_hours=p_interval_hours,recurrence_starts_at=anchor
 WHERE community_id=p_community;
END; $$;
REVOKE ALL ON FUNCTION public.save_recurring_prayer_notification(uuid,uuid,text,integer,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_recurring_prayer_notification(uuid,uuid,text,integer,jsonb,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.enqueue_prayer_notifications() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
   IF due>now() OR due<now()-interval '15 minutes' OR due<s.updated_at OR due<s.module_updated
    OR (s.recurrence_starts_at IS NOT NULL AND due<s.recurrence_starts_at) THEN CONTINUE; END IF;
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

COMMIT;
