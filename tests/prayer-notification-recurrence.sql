-- Isolated DB only, after add_notifications.sql and add_prayer_notification_recurrence.sql.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION public.recurrence_assert(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',msg; END IF; END; $$;
INSERT INTO auth.users(id) VALUES('00000000-0000-0000-0000-000000000011'),('00000000-0000-0000-0000-000000000012');
INSERT INTO public.profiles(id,name) SELECT id,'recurrence test' FROM auth.users;
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer','notifications']);
SELECT public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',
 (now() AT TIME ZONE 'Asia/Seoul')::date-2,(now() AT TIME ZONE 'Asia/Seoul')::date+2,60);
SELECT id AS campaign FROM public.prayer_campaigns LIMIT 1 \gset
SELECT public.save_prayer_notification('00000000-0000-0000-0000-000000000001',:'campaign',ARRAY['09:00','21:00'],'[{"title":"Legacy","body":"Keep me"}]',true);
SELECT public.recurrence_assert((SELECT start_time IS NULL AND times=ARRAY['09:00','21:00'] FROM public.notification_schedules),'legacy settings are not automatically converted');
SELECT public.save_recurring_prayer_notification('00000000-0000-0000-0000-000000000001',:'campaign','07:30',3,
 '[{"title":"First","body":"one"},{"title":"Second","body":"two"}]',true);
SELECT public.recurrence_assert((SELECT start_time='07:30' AND interval_hours=3 AND times=ARRAY['01:30','04:30','07:30','10:30','13:30','16:30','19:30','22:30'] FROM public.notification_schedules),'3-hour cycle crosses midnight and removes three-slot limit');
SELECT public.recurrence_assert((SELECT recurrence_starts_at=((now() AT TIME ZONE 'Asia/Seoul')::date+time '07:30') AT TIME ZONE 'Asia/Seoul' FROM public.notification_schedules),'first cycle is anchored to saved start time');
DO $$ DECLARE hours integer; c uuid; BEGIN
 SELECT id INTO c FROM public.prayer_campaigns LIMIT 1;
 FOREACH hours IN ARRAY ARRAY[24,12,6,3,2,1] LOOP
  PERFORM public.save_recurring_prayer_notification('00000000-0000-0000-0000-000000000001',c,'23:45',hours,'[{"title":"First","body":"one"}]',true);
  PERFORM public.recurrence_assert((SELECT cardinality(times)=24/hours AND interval_hours=hours AND '23:45'=ANY(times) FROM public.notification_schedules),'every permitted interval produces correct number of slots');
 END LOOP;
 FOREACH hours IN ARRAY ARRAY[0,-1,4,5,7,25] LOOP
  BEGIN
   PERFORM public.save_recurring_prayer_notification('00000000-0000-0000-0000-000000000001',c,'07:00',hours,'[{"title":"First","body":"one"}]',true);
   RAISE EXCEPTION 'invalid interval accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM='invalid interval accepted' THEN RAISE; END IF; END;
 END LOOP;
END; $$;
RESET ROLE;
UPDATE public.notification_schedules SET recurrence_starts_at=recurrence_starts_at-interval '1 day';
SELECT recurrence_starts_at AS anchor FROM public.notification_schedules \gset
SET LOCAL ROLE authenticated;
SELECT public.save_recurring_prayer_notification('00000000-0000-0000-0000-000000000001',:'campaign','23:45',1,'[{"title":"Edited","body":"message only"}]',true);
SELECT public.recurrence_assert((SELECT recurrence_starts_at=:'anchor'::timestamptz FROM public.notification_schedules),'message-only edits retain original anchor');
SELECT public.save_recurring_prayer_notification('00000000-0000-0000-0000-000000000001',:'campaign',to_char(now() AT TIME ZONE 'Asia/Seoul','HH24:MI'),1,
 '[{"title":"First","body":"one"},{"title":"Second","body":"two"}]',true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
SELECT public.save_notification_preference('00000000-0000-0000-0000-000000000001',true);
DO $$ BEGIN
 BEGIN PERFORM public.save_recurring_prayer_notification('00000000-0000-0000-0000-000000000001',NULL,'07:00',1,'[]',true);
 RAISE EXCEPTION 'member can edit recurrence'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='member can edit recurrence' THEN RAISE; END IF; END;
END; $$;
RESET ROLE;
INSERT INTO public.push_devices(user_id,device_key,endpoint,keys) VALUES
 ('00000000-0000-0000-0000-000000000012','recurrence-device','https://fcm.googleapis.com/fcm/send/test','{}');
UPDATE public.notification_schedules SET updated_at=now()-interval '1 day',recurrence_starts_at=now()+interval '1 hour';
UPDATE public.community_modules SET updated_at=now()-interval '1 day';
SELECT public.recurrence_assert(public.enqueue_prayer_notifications()=0,'do not enqueue hourly slots before first start');
UPDATE public.notification_schedules SET recurrence_starts_at=now()-interval '1 day';
SELECT public.enqueue_prayer_notifications();
SELECT public.enqueue_prayer_notifications();
SELECT public.recurrence_assert((SELECT count(*)=1 FROM public.notification_rounds),'hourly slots enqueue exactly once');
SELECT public.recurrence_assert((SELECT cardinality(times)=24 FROM public.notification_schedules),'hourly schedule retains 24 daily slots');
SET LOCAL ROLE authenticated;
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date,0,true);
RESET ROLE;
SELECT public.recurrence_assert(public.claim_notification_delivery() IS NULL,'today completion still suppresses recurring delivery');
SELECT public.recurrence_assert((SELECT bool_and(state='skipped') FROM public.notification_deliveries),'completion suppression recorded');
ROLLBACK;
