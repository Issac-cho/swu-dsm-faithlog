-- Isolated local DB ONLY. This suite deliberately commits separate transactions to test real rank events.
\set ON_ERROR_STOP on
CREATE OR REPLACE FUNCTION public.engagement_assert(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',msg; END IF; END; $$;
CREATE OR REPLACE FUNCTION public.collect_engagement(p_kind text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE item jsonb; n integer:=0;
BEGIN LOOP
 item:=public.claim_notification_type(p_kind); EXIT WHEN item IS NULL;
 PERFORM public.finish_notification_delivery((item->>'id')::uuid,(item->>'token')::uuid,'accepted'); n:=n+1;
END LOOP; RETURN n; END; $$;
BEGIN;
INSERT INTO auth.users(id) SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid FROM generate_series(11,14) n;
INSERT INTO public.profiles(id,name) SELECT id,'alarm test' FROM auth.users WHERE id<>'00000000-0000-0000-0000-000000000017';
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',false);
-- Operators may configure the fixture before memberships exist.
INSERT INTO public.system_operators(user_id) VALUES('00000000-0000-0000-0000-000000000011');
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','cell','talent','notifications']);
INSERT INTO public.cells(id,community_id,name) VALUES
 ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000001','A'),
 ('00000000-0000-0000-0000-000000000102','00000000-0000-0000-0000-000000000001','B'),
 ('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000001','C');
INSERT INTO public.community_memberships(community_id,user_id,role,cell_id) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin','00000000-0000-0000-0000-000000000101'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member','00000000-0000-0000-0000-000000000102'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013','member','00000000-0000-0000-0000-000000000101'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000014','member',NULL);
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES
 ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',30,'CHECKLIST_COMPLETED'),
 ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',10,'CHECKLIST_COMPLETED');
INSERT INTO public.push_devices(user_id,device_key,endpoint,keys) SELECT id,id::text,'https://fcm.googleapis.com/fcm/send/'||id,'{}' FROM auth.users WHERE id<>'00000000-0000-0000-0000-000000000017';
INSERT INTO public.push_devices(user_id,device_key,endpoint,keys) VALUES('00000000-0000-0000-0000-000000000011','second','https://web.push.apple.com/a','{}');
SELECT public.save_rank_alarm_settings('00000000-0000-0000-0000-000000000001',true,true);
DO $$ DECLARE uid uuid; BEGIN
 FOR uid IN SELECT user_id FROM public.community_memberships LOOP
  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  PERFORM public.set_rank_alarm_preference('00000000-0000-0000-0000-000000000001','cell_overtaken',true);
  PERFORM public.set_rank_alarm_preference('00000000-0000-0000-0000-000000000001','cell_leader',true);
 END LOOP;
END; $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',false);
SELECT public.save_checklist_alarm('00000000-0000-0000-0000-000000000001',to_char(now() AT TIME ZONE 'Asia/Seoul','HH24:MI'),1,ARRAY['통독','기도']);
UPDATE public.checklist_alarm_settings SET updated_at=now()-interval '1 day',anchor_at=now()-interval '1 day',
 item_since=jsonb_build_object('통독',now()-interval '1 day','기도',now()-interval '1 day');
SELECT public.toggle_checklist_record((SELECT id FROM public.checklist_items WHERE user_id='00000000-0000-0000-0000-000000000011' AND name='통독' LIMIT 1),(now() AT TIME ZONE 'Asia/Seoul')::date,true);
COMMIT;
SELECT public.engagement_assert((SELECT count(*)=0 FROM public.engagement_events WHERE kind<>'checklist_reminder'),'initialization and seeding do not emit competition events');
SELECT public.enqueue_checklist_alarms();
SELECT public.enqueue_checklist_alarms();
SELECT public.engagement_assert((SELECT count(*)=2 FROM public.notification_deliveries d JOIN public.notification_rounds r ON r.id=d.round_id WHERE r.engagement_id IS NOT NULL),'only incomplete prayer on two devices; enqueue deduplicates');
SELECT public.save_checklist_alarm('00000000-0000-0000-0000-000000000001',(SELECT start_time FROM public.checklist_alarm_settings WHERE user_id='00000000-0000-0000-0000-000000000011'),1,ARRAY['기도']);
SELECT public.engagement_assert(EXISTS(SELECT 1 FROM public.engagement_events WHERE checklist_name='기도' AND public.engagement_eligible(id,'00000000-0000-0000-0000-000000000011')),'disabling reading never cancels the independent prayer reminder');
SELECT public.toggle_checklist_record((SELECT id FROM public.checklist_items WHERE user_id='00000000-0000-0000-0000-000000000011' AND name='기도' LIMIT 1),(now() AT TIME ZONE 'Asia/Seoul')::date,true);
SELECT public.engagement_assert(public.collect_engagement('checklist_reminder')=0,'completion before claim cancels remaining devices');
SELECT public.toggle_checklist_record((SELECT id FROM public.checklist_items WHERE user_id='00000000-0000-0000-0000-000000000011' AND name='기도' LIMIT 1),(now() AT TIME ZONE 'Asia/Seoul')::date,false);
SELECT public.engagement_assert(public.collect_engagement('checklist_reminder')=0,'unchecking does not replay consumed round');
-- Strict overtake B(40) > A(30), then A(50) > B(40), then B(60) > A(50), each its own committed event.
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',30,'CHECKLIST_COMPLETED');
SELECT public.engagement_assert(public.collect_engagement('cell_overtaken')=3,'overtaken A recipients and every active device only');
SELECT public.engagement_assert(public.collect_engagement('cell_leader')=5,'leader change reaches all opted-in members including cell-unassigned');
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',20,'CHECKLIST_COMPLETED');
SELECT public.engagement_assert(public.collect_engagement('cell_overtaken')=1,'reverse overtake reaches B');
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',20,'CHECKLIST_COMPLETED');
SELECT public.engagement_assert((SELECT count(*)=3 FROM public.engagement_events WHERE kind='cell_leader'),'three real leadership changes, no cooldown');
SELECT public.engagement_assert((SELECT max(occurred_at)-min(occurred_at)<interval '10 minutes' FROM public.engagement_events WHERE kind='cell_leader'),'all changes occur within ten minutes');
SELECT public.engagement_assert(public.collect_engagement('cell_overtaken')=3,'repeated overtake is not suppressed');
SELECT public.collect_engagement('cell_leader');
BEGIN;
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES
 ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',20,'CHECKLIST_COMPLETED'),
 ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',20,'CHECKLIST_COMPLETED');
COMMIT;
SELECT public.engagement_assert((SELECT count(*)=3 FROM public.engagement_events WHERE kind='cell_leader'),'atomic transaction ignores temporary intermediate leadership');
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',10,'CHECKLIST_COMPLETED');
SELECT public.engagement_assert((SELECT count(*)=3 FROM public.engagement_events WHERE kind='cell_leader'),'tie entry is not a leadership change');
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',1,'CHECKLIST_COMPLETED');
SELECT public.engagement_assert((SELECT count(*)=4 FROM public.engagement_events WHERE kind='cell_leader'),'different sole leader after tie is announced');
BEGIN;
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',500,'CHECKLIST_COMPLETED');
ROLLBACK;
SELECT public.engagement_assert((SELECT count(*)=4 FROM public.engagement_events WHERE kind='cell_leader'),'rolled-back transactions never publish an event');
SELECT public.reset_community_talents('00000000-0000-0000-0000-000000000001');
SELECT public.engagement_assert((SELECT count(*)=4 FROM public.engagement_events WHERE kind='cell_leader'),'reset creates no competition event');
SELECT public.engagement_assert(public.collect_engagement('cell_competition')=0,'reset invalidates stale pending rank news');
SELECT public.engagement_assert((SELECT count(*)=0 FROM public.rank_alarm_pending),'pending transaction markers are drained');
SELECT public.engagement_assert((SELECT state='paused' FROM public.notification_items WHERE kind='personal' AND owner_id='00000000-0000-0000-0000-000000000017'),'legacy personal schedule archived');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.save_rank_alarm_settings('00000000-0000-0000-0000-000000000001',true,true); RAISE EXCEPTION 'member changed admin settings';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='member changed admin settings' THEN RAISE; END IF; END;
 BEGIN PERFORM public.enqueue_checklist_alarms(); RAISE EXCEPTION 'worker callable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.save_notification_item(gen_random_uuid(),'personal',NULL,'forged','free form','self',now()+interval '1 hour',1,NULL,'schedule'); RAISE EXCEPTION 'legacy create allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='legacy create allowed' THEN RAISE; END IF; END;
END; $$;
RESET ROLE;
