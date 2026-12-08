-- Isolated PostgreSQL database only, after add_notification_types.sql.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION public.types_assert(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',msg; END IF; END; $$;
CREATE FUNCTION public.collect_test_notifications(p_kind text) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE item jsonb; users uuid[]:='{}'; uid uuid;
BEGIN
 LOOP
  item:=public.claim_notification_type(p_kind); EXIT WHEN item IS NULL;
  SELECT user_id INTO uid FROM public.push_devices WHERE id=(item->>'device_id')::uuid;
  users:=array_append(users,uid);
  PERFORM public.finish_notification_delivery((item->>'id')::uuid,(item->>'token')::uuid,'accepted');
 END LOOP;
 RETURN users;
END; $$;
INSERT INTO auth.users(id) SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid FROM generate_series(11,16) n;
INSERT INTO public.profiles(id,name) SELECT id,'test' FROM auth.users;
INSERT INTO public.communities(id,name) VALUES('00000000-0000-0000-0000-000000000002','other');
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member'),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000011','admin'),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000013','sub_admin');
INSERT INTO public.system_operators(user_id) VALUES('00000000-0000-0000-0000-000000000015');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['notifications']);
SELECT public.types_assert((SELECT count(*)=0 FROM public.notification_global_preferences),'new kinds are not automatically opted in');
DO $$ BEGIN
 BEGIN PERFORM public.save_notification_item(gen_random_uuid(),'operator_announcement',NULL,'forged','test','all',NULL,NULL,NULL,'now'); RAISE EXCEPTION 'nonoperator can broadcast';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='nonoperator can broadcast' THEN RAISE; END IF; END;
 BEGIN PERFORM public.claim_notification_type(NULL); RAISE EXCEPTION 'public worker callable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.notification_items(id) VALUES(gen_random_uuid()); RAISE EXCEPTION 'direct writes allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END; $$;
SELECT public.set_notification_preference('community_announcement','00000000-0000-0000-0000-000000000001',true);
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000001','community_announcement','00000000-0000-0000-0000-000000000001','Community','No prayer module needed','community',NULL,NULL,NULL,'now');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
SELECT public.set_notification_preference('community_announcement','00000000-0000-0000-0000-000000000001',true);
SELECT public.types_assert((SELECT count(*)=0 FROM public.notification_items),'member cannot read unpublished announcements');
DO $$ BEGIN
 BEGIN PERFORM public.save_notification_item(gen_random_uuid(),'community_announcement','00000000-0000-0000-0000-000000000001','forged','test','community',NULL,NULL,NULL,'now'); RAISE EXCEPTION 'member can announce';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='member can announce' THEN RAISE; END IF; END;
END; $$;
RESET ROLE;
INSERT INTO public.push_devices(user_id,device_key,endpoint,keys)
 SELECT id,id::text,'https://fcm.googleapis.com/fcm/send/'||id,'{}' FROM auth.users WHERE id<>'00000000-0000-0000-0000-000000000016';
INSERT INTO public.push_devices(user_id,device_key,endpoint,keys) VALUES
 ('00000000-0000-0000-0000-000000000011','admin-second','https://web.push.apple.com/admin','{}'),
 ('00000000-0000-0000-0000-000000000014','outsider-second','https://web.push.apple.com/outsider','{}');
UPDATE public.notification_preferences SET enabled_at=now()-interval '1 day';
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second',updated_at=now()-interval '2 seconds';
SELECT public.enqueue_notification_items();
SELECT public.enqueue_notification_items();
SELECT public.types_assert((SELECT count(*)=1 FROM public.notification_rounds),'announcement round deduplicated');
SELECT public.types_assert(cardinality(public.collect_test_notifications('community_announcement'))=3,'community scope only, every registered device once');
SELECT public.types_assert((SELECT state='sent' FROM public.notification_items LIMIT 1),'one-off state reconciled');
SET LOCAL ROLE authenticated;
SELECT public.types_assert((SELECT count(*)=1 FROM public.notification_items),'member can read published own-community announcement');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000014',true);
SELECT public.types_assert((SELECT count(*)=0 FROM public.notification_items),'outsider cannot read community content');
SELECT public.set_notification_preference('personal',NULL,true);
SELECT public.set_notification_preference('operator_announcement',NULL,true);
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000002','personal',NULL,'Personal','Works without membership','self',now()+interval '1 hour',1,NULL,'schedule');
RESET ROLE;
UPDATE public.notification_global_preferences SET personal_enabled_at=now()-interval '1 day',operator_enabled_at=now()-interval '1 day';
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second',updated_at=now()-interval '2 seconds' WHERE kind='personal';
SELECT public.enqueue_notification_items();
SELECT public.types_assert(cardinality(public.collect_test_notifications('personal'))=2,'personal targets owner on multiple devices, without community');
SELECT public.types_assert((SELECT state='scheduled' AND next_run_at>now() FROM public.notification_items WHERE kind='personal'),'repeat progresses to future slot');
SET LOCAL ROLE authenticated;
SELECT public.control_notification_item('10000000-0000-0000-0000-000000000002','pause');
SELECT public.control_notification_item('10000000-0000-0000-0000-000000000002','resume');
SELECT public.control_notification_item('10000000-0000-0000-0000-000000000002','delete');
SELECT public.types_assert((SELECT count(*)=0 FROM public.notification_items WHERE kind='personal'),'deleted personal content not readable');
RESET ROLE;
SELECT public.types_assert((SELECT title='' AND body='' FROM public.notification_items WHERE kind='personal'),'personal deletion erases stored content');
SELECT public.types_assert((SELECT bool_and(message='{}') FROM public.notification_rounds WHERE item_id='10000000-0000-0000-0000-000000000002'),'personal deletion also erases snapshots');
DO $$ DECLARE uid uuid; BEGIN
 FOR uid IN SELECT id FROM auth.users WHERE id<>'00000000-0000-0000-0000-000000000016' LOOP
  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  PERFORM public.set_notification_preference('operator_announcement',NULL,true);
 END LOOP;
END; $$;
UPDATE public.notification_global_preferences SET operator_enabled_at=now()-interval '1 day';
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000015',true);
SET LOCAL ROLE authenticated;
SELECT public.types_assert((public.notification_audience_preview('operator_announcement',NULL,'all')->>'accounts')::integer=6,'all audience includes unaffiliated accounts');
SELECT public.types_assert((public.notification_audience_preview('operator_announcement',NULL,'admins')->>'accounts')::integer=2,'multiple admin memberships deduplicate; operator-only excluded');
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000003','operator_announcement',NULL,'For all','Everyone','all',NULL,NULL,NULL,'now');
RESET ROLE;
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second',updated_at=now()-interval '2 seconds' WHERE id='10000000-0000-0000-0000-000000000003';
SELECT public.enqueue_notification_items();
SELECT public.types_assert(cardinality(public.collect_test_notifications('operator_announcement'))=7,'all broadcast includes unaffiliated and multiple devices');
SET LOCAL ROLE authenticated;
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000004','operator_announcement',NULL,'For admins','Leadership','admins',NULL,NULL,NULL,'now');
RESET ROLE;
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second',updated_at=now()-interval '2 seconds' WHERE id='10000000-0000-0000-0000-000000000004';
SELECT public.enqueue_notification_items();
UPDATE public.community_memberships SET role='member' WHERE user_id='00000000-0000-0000-0000-000000000013';
SELECT public.types_assert(cardinality(public.collect_test_notifications('operator_announcement'))=2,'role loss before sending skips former subadmin; admin gets each device once');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000013',true);
SET LOCAL ROLE authenticated;
SELECT public.types_assert((SELECT count(*)=0 FROM public.notification_items WHERE audience='admins'),'former leader cannot read admin-only content');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000015',true);
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000005','operator_announcement',NULL,'Held','Revoked sender','all',now()+interval '1 hour',NULL,NULL,'schedule');
RESET ROLE;
DELETE FROM public.system_operators;
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second',updated_at=now()-interval '2 seconds' WHERE id='10000000-0000-0000-0000-000000000005';
SELECT public.enqueue_notification_items();
SELECT public.types_assert((SELECT state='held' FROM public.notification_items WHERE id='10000000-0000-0000-0000-000000000005'),'sender privilege loss holds scheduled broadcast');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SET LOCAL ROLE authenticated;
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000006','community_announcement','00000000-0000-0000-0000-000000000001','Paused','No catchup','community',now()+interval '1 hour',NULL,NULL,'schedule');
RESET ROLE;
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second' WHERE id='10000000-0000-0000-0000-000000000006';
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001','{}');
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['notifications']);
RESET ROLE;
SELECT public.types_assert((SELECT state='expired' FROM public.notification_items WHERE id='10000000-0000-0000-0000-000000000006'),'module pause/reactivation never replays missed one-off');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000014',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE n integer; first_id uuid; BEGIN
 FOR n IN 1..10 LOOP
  first_id:=public.save_notification_item(gen_random_uuid(),'personal',NULL,'Limit test','Owner only','self',now()+interval '2 hours',3,NULL,'schedule');
 END LOOP;
 PERFORM public.control_notification_item(first_id,'pause');
 PERFORM public.control_notification_item(first_id,'resume');
 PERFORM public.types_assert((SELECT next_run_at=scheduled_at FROM public.notification_items WHERE id=first_id),'resuming a future repeat never schedules before first start');
 BEGIN
  PERFORM public.save_notification_item(gen_random_uuid(),'personal',NULL,'Eleventh','No','self',now()+interval '1 hour',1,NULL,'schedule');
  RAISE EXCEPTION 'personal limit bypass';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='personal limit bypass' THEN RAISE; END IF; END;
END; $$;
SELECT public.types_assert(jsonb_array_length(public.notification_management('personal',NULL)->'items')=10,'management lists only owned, nondeleted items');
SELECT public.types_assert((public.notification_management('personal',NULL)->'items'->0->'events') IS NOT NULL,'management includes actor audit trail');
RESET ROLE;
INSERT INTO public.system_operators(user_id) VALUES('00000000-0000-0000-0000-000000000015');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000015',true);
SET LOCAL ROLE authenticated;
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000003','operator_announcement',NULL,'For all','Everyone','all',NULL,NULL,NULL,'now');
RESET ROLE;
SELECT public.types_assert((SELECT count(*)=1 FROM public.notification_rounds WHERE item_id='10000000-0000-0000-0000-000000000003'),'replayed send request does not re-broadcast');
SET LOCAL ROLE authenticated;
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000007','operator_announcement',NULL,'Late checks','Respect opt-out','all',NULL,NULL,NULL,'now');
RESET ROLE;
UPDATE public.notification_items SET scheduled_at=now()-interval '1 second',next_run_at=now()-interval '1 second',updated_at=now()-interval '2 seconds' WHERE id='10000000-0000-0000-0000-000000000007';
SELECT public.enqueue_notification_items();
UPDATE public.notification_global_preferences SET operator_enabled=false WHERE user_id='00000000-0000-0000-0000-000000000012';
UPDATE public.push_devices SET active=false WHERE device_key='admin-second';
SELECT public.types_assert(cardinality(public.collect_test_notifications('operator_announcement'))=5,'opt-out and device detachment after snapshot are rechecked');
SET LOCAL ROLE authenticated;
SELECT public.save_notification_item('10000000-0000-0000-0000-000000000008','operator_announcement',NULL,'Still valid','24 hour TTL','all',NULL,NULL,NULL,'now');
RESET ROLE;
UPDATE public.notification_items SET scheduled_at=now()-interval '23 hours',next_run_at=now()-interval '23 hours',updated_at=now()-interval '2 days' WHERE id='10000000-0000-0000-0000-000000000008';
SELECT public.enqueue_notification_items();
SELECT public.types_assert(cardinality(public.collect_test_notifications('operator_announcement'))=5,'broadcast TTL can span midnight independently of prayer daily rules');
ROLLBACK;
