-- Isolated local DB only, after modules-bootstrap and add_prayer_module/add_notifications.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION public.notification_assert(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',msg; END IF; END; $$;
INSERT INTO auth.users(id) VALUES('00000000-0000-0000-0000-000000000011'),('00000000-0000-0000-0000-000000000012'),('00000000-0000-0000-0000-000000000013');
INSERT INTO public.profiles(id,name) SELECT id,'notification test' FROM auth.users;
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer','notifications']);
SELECT public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',
 (now() AT TIME ZONE 'Asia/Seoul')::date-1,(now() AT TIME ZONE 'Asia/Seoul')::date+1,60);
SELECT id AS campaign FROM public.prayer_campaigns LIMIT 1 \gset
SELECT public.save_prayer_notification('00000000-0000-0000-0000-000000000001',:'campaign',
 ARRAY[to_char(now() AT TIME ZONE 'Asia/Seoul','HH24:MI')],
 '[{"title":"First","body":"Pray"},{"title":"Second","body":"Together"}]',true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
SELECT public.save_notification_preference('00000000-0000-0000-0000-000000000001',true);
SELECT public.notification_assert((SELECT count(*)=0 FROM public.notification_schedules),'member cannot read admin schedules');
DO $$ BEGIN
 BEGIN PERFORM public.enqueue_prayer_notifications(); RAISE EXCEPTION 'worker publicly callable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM count(*) FROM public.push_devices; RAISE EXCEPTION 'subscriptions readable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.save_prayer_notification('00000000-0000-0000-0000-000000000001',NULL,ARRAY['21:00'],'[]',true);
 RAISE EXCEPTION 'member write allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='member write allowed' THEN RAISE; END IF; END;
END; $$;
RESET ROLE;
INSERT INTO public.push_devices(user_id,device_key,endpoint,keys) VALUES
 ('00000000-0000-0000-0000-000000000012','device-a','https://fcm.googleapis.com/fcm/send/a','{}'),
 ('00000000-0000-0000-0000-000000000012','device-b','https://web.push.apple.com/b','{}');
UPDATE public.notification_schedules SET updated_at=now()-interval '1 day';
UPDATE public.community_modules SET updated_at=now()-interval '1 day';
SELECT public.enqueue_prayer_notifications();
SELECT public.enqueue_prayer_notifications();
SELECT public.notification_assert((SELECT count(*)=1 FROM public.notification_rounds),'round deduplicated');
SELECT public.notification_assert((SELECT count(*)=2 FROM public.notification_deliveries),'one delivery per registered device');
SELECT public.notification_assert((SELECT cursor=1 FROM public.notification_schedules),'cursor advances once');
SELECT public.claim_notification_delivery() AS claimed \gset
SELECT public.notification_assert((:'claimed'::jsonb->>'title')='First','message snapshot selected');
SELECT public.finish_notification_delivery((:'claimed'::jsonb->>'id')::uuid,(:'claimed'::jsonb->>'token')::uuid,'retry','503');
UPDATE public.notification_deliveries SET next_attempt_at=now()-interval '1 minute' WHERE state='pending';
SET LOCAL ROLE authenticated;
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date,0,true);
RESET ROLE;
SELECT public.notification_assert(public.claim_notification_delivery() IS NULL,'0-minute completed check suppresses all remaining devices/retries');
SELECT public.notification_assert((SELECT bool_and(state='skipped') FROM public.notification_deliveries),'all remaining skipped');
SET LOCAL ROLE authenticated;
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date,0,false);
RESET ROLE;
SELECT public.notification_assert(public.claim_notification_delivery() IS NULL,'unchecking never replays past attempts');
SELECT public.notification_assert(public.prayer_notification_eligible((SELECT id FROM public.notification_schedules),
 '00000000-0000-0000-0000-000000000012',(now() AT TIME ZONE 'Asia/Seoul')::date),'unchecking permits future rounds');
SET LOCAL ROLE authenticated;
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date-1,1,true);
RESET ROLE;
SELECT public.notification_assert(public.prayer_notification_eligible((SELECT id FROM public.notification_schedules),
 '00000000-0000-0000-0000-000000000012',(now() AT TIME ZONE 'Asia/Seoul')::date),'yesterday completion does not suppress today');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer']);
RESET ROLE;
SELECT public.notification_assert(NOT public.prayer_notification_eligible((SELECT id FROM public.notification_schedules),
 '00000000-0000-0000-0000-000000000012',(now() AT TIME ZONE 'Asia/Seoul')::date),'module disabled blocks eligibility');
SELECT public.notification_assert((SELECT enabled AND jsonb_array_length(messages)=2 FROM public.notification_schedules),'paused settings retained');
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer','notifications']);
RESET ROLE;
DELETE FROM public.notification_rounds;
SELECT public.enqueue_prayer_notifications();
SELECT public.notification_assert((SELECT count(*)=0 FROM public.notification_rounds),'reactivation cannot catch up past slots');
-- Isolate terminal delivery outcomes from reactivation barriers.
UPDATE public.notification_schedules SET updated_at=now()-interval '1 day';
INSERT INTO public.notification_rounds(schedule_id,scheduled_at,expires_at,message)
 SELECT id,now(),now()+interval '5 minutes','{"title":"Second","body":"Together"}' FROM public.notification_schedules RETURNING id AS round \gset
INSERT INTO public.notification_deliveries(round_id,device_id,user_id)
 SELECT :'round',id,user_id FROM public.push_devices WHERE device_key='device-a';
SELECT public.claim_notification_delivery() AS final_claim \gset
SELECT public.finish_notification_delivery((:'final_claim'::jsonb->>'id')::uuid,gen_random_uuid(),'accepted');
SELECT public.notification_assert((SELECT state='sending' FROM public.notification_deliveries LIMIT 1),'wrong token cannot finish another claim');
SELECT public.finish_notification_delivery((:'final_claim'::jsonb->>'id')::uuid,(:'final_claim'::jsonb->>'token')::uuid,'accepted');
SELECT public.notification_assert(public.claim_notification_delivery() IS NULL,'accepted delivery cannot be claimed twice');
UPDATE public.notification_deliveries SET state='pending',attempts=2;
SELECT public.claim_notification_delivery() AS last_retry \gset
SELECT public.finish_notification_delivery((:'last_retry'::jsonb->>'id')::uuid,(:'last_retry'::jsonb->>'token')::uuid,'retry','503');
SELECT public.notification_assert((SELECT state='failed' AND attempts=3 FROM public.notification_deliveries LIMIT 1),'retry limit is three total attempts');
UPDATE public.notification_deliveries SET state='pending',next_attempt_at=now();
UPDATE public.notification_rounds SET expires_at=now()-interval '1 second';
SELECT public.notification_assert(public.claim_notification_delivery() IS NULL,'expired delivery never claimed');
SELECT public.notification_assert((SELECT state='expired' FROM public.notification_deliveries LIMIT 1),'expired state recorded');
UPDATE public.notification_deliveries SET state='sending',claimed_at=now()-interval '3 minutes';
SELECT public.enqueue_prayer_notifications();
SELECT public.notification_assert((SELECT state='unknown' FROM public.notification_deliveries LIMIT 1),'interrupted worker is not resent');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000013',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.save_notification_preference('00000000-0000-0000-0000-000000000001',true);
 RAISE EXCEPTION 'outsider allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='outsider allowed' THEN RAISE; END IF; END;
END; $$;
RESET ROLE;
ROLLBACK;
