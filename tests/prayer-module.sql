-- Isolated test database only, after tests/modules-bootstrap.sql.
\set ON_ERROR_STOP on
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
-- Migration is applied by the test runner before this transactional suite.
BEGIN;
CREATE FUNCTION public.prayer_assert(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',message; END IF; END $$;
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-000000000011'),('00000000-0000-0000-0000-000000000012'),('00000000-0000-0000-0000-000000000013');
INSERT INTO public.profiles(id,name) SELECT id,'test' FROM auth.users;
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
INSERT INTO public.talent_policies(community_id,checklist_name,talent_amount,is_bonus) VALUES ('00000000-0000-0000-0000-000000000001','기도',10,false);
SET LOCAL ROLE authenticated;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer','talent']);
SELECT public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',
 (now() AT TIME ZONE 'Asia/Seoul')::date-30,(now() AT TIME ZONE 'Asia/Seoul')::date,600);
SELECT id AS campaign FROM public.prayer_campaigns LIMIT 1 \gset
SELECT set_config('test.prayer_campaign', :'campaign', true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date-30,30,true);
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date-30,50,true);
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date-30,50,true);
SELECT public.prayer_assert((SELECT count(*)=1 AND sum(minutes)=50 FROM public.prayer_records),'historical update replaces, retries do not duplicate');
SELECT public.prayer_assert(NOT EXISTS(SELECT 1 FROM public.talent_transactions),'no historical reward');
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date,40,true);
SELECT public.prayer_assert((SELECT personal_minutes=90 AND community_minutes=90 AND range_minutes=40
 FROM public.prayer_summary(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date,(now() AT TIME ZONE 'Asia/Seoul')::date)),'inclusive dates and selected range');
SELECT public.prayer_assert((SELECT sum(amount)=10 FROM public.talent_transactions),'recent checklist reward preserved');
SELECT public.save_prayer_record(:'campaign',(now() AT TIME ZONE 'Asia/Seoul')::date,40,true);
SELECT public.prayer_assert((SELECT sum(amount)=10 FROM public.talent_transactions),'repeat save does not duplicate reward');
SELECT public.toggle_checklist_record((SELECT id FROM public.checklist_items WHERE user_id=auth.uid() AND name='기도' LIMIT 1),
 (now() AT TIME ZONE 'Asia/Seoul')::date,false);
SELECT public.prayer_assert((SELECT sum(minutes)=50 FROM public.prayer_records),'normal checklist uncheck removes minutes');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SELECT public.prayer_assert(NOT EXISTS(SELECT 1 FROM public.prayer_records),'admin cannot read member time rows');
SELECT public.prayer_assert((SELECT personal_minutes=0 AND community_minutes=50 FROM public.prayer_summary(:'campaign',
 (now() AT TIME ZONE 'Asia/Seoul')::date-30,(now() AT TIME ZONE 'Asia/Seoul')::date)),'admin sees aggregate only');
DO $$ BEGIN
 BEGIN
  PERFORM public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',current_date-29,current_date,600);
  RAISE EXCEPTION 'overlap unexpectedly allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='overlap unexpectedly allowed' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
DO $$ DECLARE campaign uuid; BEGIN
 SELECT id INTO campaign FROM public.prayer_campaigns LIMIT 1;
 BEGIN
  PERFORM public.save_prayer_record(campaign,(now() AT TIME ZONE 'Asia/Seoul')::date-31,10,true);
  RAISE EXCEPTION 'out of range unexpectedly allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='out of range unexpectedly allowed' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.save_prayer_record(campaign,(now() AT TIME ZONE 'Asia/Seoul')::date,1441,true);
  RAISE EXCEPTION 'invalid duration unexpectedly allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='invalid duration unexpectedly allowed' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',current_date+1,current_date+2,60);
  RAISE EXCEPTION 'member settings unexpectedly allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='member settings unexpectedly allowed' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000013',true);
DO $$ DECLARE campaign uuid; BEGIN
 -- A forged known ID must still fail even when RLS hides the campaign.
 SELECT id INTO campaign FROM public.prayer_campaigns LIMIT 1;
 IF campaign IS NOT NULL THEN RAISE EXCEPTION 'outsider sees campaign'; END IF;
 BEGIN
  PERFORM public.prayer_summary(current_setting('test.prayer_campaign')::uuid,current_date,current_date);
  RAISE EXCEPTION 'outsider summary unexpectedly allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='outsider summary unexpectedly allowed' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SELECT public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',
 (now() AT TIME ZONE 'Asia/Seoul')::date-60,(now() AT TIME ZONE 'Asia/Seoul')::date-31,300);
SELECT id AS older_campaign FROM public.prayer_campaigns WHERE id <> :'campaign' LIMIT 1 \gset
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
SELECT public.save_prayer_record(:'older_campaign',(now() AT TIME ZONE 'Asia/Seoul')::date-31,60,true);
SELECT public.prayer_assert((SELECT community_minutes=60 FROM public.prayer_summary(:'older_campaign',
 (now() AT TIME ZONE 'Asia/Seoul')::date-60,(now() AT TIME ZONE 'Asia/Seoul')::date-31)),'ended campaign accepts edits');
SELECT public.prayer_assert((SELECT community_minutes=50 FROM public.prayer_summary(:'campaign',
 (now() AT TIME ZONE 'Asia/Seoul')::date-30,(now() AT TIME ZONE 'Asia/Seoul')::date)),'campaigns remain independent');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist']);
DO $$ BEGIN
 BEGIN
  PERFORM public.save_prayer_record(current_setting('test.prayer_campaign')::uuid,current_date,30,true);
  RAISE EXCEPTION 'disabled write unexpectedly allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='disabled write unexpectedly allowed' THEN RAISE; END IF; END;
END $$;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer']);
SELECT public.prayer_assert((SELECT community_minutes=50 FROM public.prayer_summary(:'campaign',
 (now() AT TIME ZONE 'Asia/Seoul')::date-30,(now() AT TIME ZONE 'Asia/Seoul')::date)),'disable preserves records');
RESET ROLE;
INSERT INTO public.system_operators(user_id) VALUES ('00000000-0000-0000-0000-000000000013');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000013',true);
SELECT public.prayer_assert(NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id=auth.uid()),'operator is outside target community');
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist','prayer','cell','talent']);
SELECT public.save_prayer_campaign('00000000-0000-0000-0000-000000000001',
 (now() AT TIME ZONE 'Asia/Seoul')::date-30,(now() AT TIME ZONE 'Asia/Seoul')::date,1200,:'campaign');
SELECT public.prayer_assert((SELECT target_minutes=1200 FROM public.prayer_campaigns WHERE id=:'campaign'),'operator reads and updates prayer settings');
SELECT public.prayer_assert(NOT EXISTS(SELECT 1 FROM public.prayer_records),'operator cannot read individual prayer durations');
INSERT INTO public.cells(id,community_id,name) VALUES ('00000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000001','before');
UPDATE public.cells SET name='after' WHERE id='00000000-0000-0000-0000-000000000099';
SELECT public.prayer_assert((SELECT name='after' FROM public.cells WHERE id='00000000-0000-0000-0000-000000000099'),'operator renames cells');
DELETE FROM public.cells WHERE id='00000000-0000-0000-0000-000000000099';
SELECT public.prayer_assert(NOT EXISTS(SELECT 1 FROM public.cells WHERE id='00000000-0000-0000-0000-000000000099'),'operator deletes cells');
SELECT public.reset_community_talents('00000000-0000-0000-0000-000000000001');
SELECT public.prayer_assert(NOT EXISTS(SELECT 1 FROM public.talent_transactions WHERE community_id='00000000-0000-0000-0000-000000000001'),'operator resets community talents');
ROLLBACK;
