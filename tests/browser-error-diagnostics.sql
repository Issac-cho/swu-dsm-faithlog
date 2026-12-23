-- Fresh isolated local database only. Never run this test on production.
\set ON_ERROR_STOP on
\ir error-records.sql
\ir ../supabase/add_browser_error_diagnostics.sql
\ir ../supabase/add_browser_error_diagnostics.sql
BEGIN;
INSERT INTO public.profiles(id,name) VALUES ('a0000000-0000-4000-8000-000000000001','operator'),('a0000000-0000-4000-8000-000000000002','member');
INSERT INTO public.system_operators(user_id) VALUES ('a0000000-0000-4000-8000-000000000001');
SET LOCAL ROLE service_role;
DO $$
DECLARE ref text:='FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  actor uuid:='a0000000-0000-4000-8000-000000000002'; page text:='11111111-1111-4111-8111-111111111111';
  r jsonb; d jsonb; e jsonb; attempt text:='22222222-2222-4222-8222-222222222222'; event_id uuid:=gen_random_uuid(); n integer;
BEGIN
  r:=jsonb_build_object('version',1,'event','application_error','source','browser','timestamp',now(),'reference',ref,'operation','browser.render','category','temporary','severity','error');
  d:=jsonb_build_object('pageId',page,'errorIndex',1,'clientDeploymentId','dpl_browser123');
  IF NOT public.record_browser_error(r,actor,gen_random_uuid(),d) THEN RAISE EXCEPTION 'initial browser diagnostic rejected'; END IF;
  PERFORM public.record_browser_error(r,actor,gen_random_uuid(),d);
  IF (SELECT count(*) FROM public.app_error_observations)<>1 THEN RAISE EXCEPTION 'resend duplicated initial observation'; END IF;
  PERFORM public.record_app_error(r || '{"source":"server","operation":"request.render","message":"authoritative","serverDeploymentId":"dpl_server456"}'::jsonb);
  IF (SELECT record->>'message' FROM public.app_errors WHERE reference=ref)<>'authoritative' THEN RAISE EXCEPTION 'server upgrade failed'; END IF;
  IF (SELECT count(*) FROM public.app_error_observations)<>1 THEN RAISE EXCEPTION 'server upgrade erased browser diagnostic'; END IF;
  e:=jsonb_build_object('timestamp',now(),'pageId',page,'attemptId',attempt,'method','retry','outcome','page_rendered','diagnostics',jsonb_build_object('pageId',page,'request',jsonb_build_object('httpStatus',503)));
  IF public.record_error_recovery(ref,event_id,actor,e)<>'missing' THEN RAISE EXCEPTION 'accepted outcome without start'; END IF;
  IF public.record_error_recovery(ref,event_id,'a0000000-0000-4000-8000-000000000001',e || '{"outcome":"started"}')<>'missing' THEN RAISE EXCEPTION 'another actor forged recovery'; END IF;
  IF public.record_error_recovery(ref,event_id,actor,e || '{"pageId":"33333333-3333-4333-8333-333333333333","outcome":"started"}')<>'missing' THEN RAISE EXCEPTION 'wrong page forged recovery'; END IF;
  IF public.record_error_recovery(ref,gen_random_uuid(),actor,e || '{"outcome":"started"}')<>'stored' THEN RAISE EXCEPTION 'start not stored'; END IF;
  IF public.record_error_recovery(ref,event_id,actor,e)<>'stored' THEN RAISE EXCEPTION 'outcome not stored'; END IF;
  PERFORM public.record_error_recovery(ref,event_id,actor,e);
  IF (SELECT count(*) FROM public.app_error_observations WHERE kind='recovery')<>2 THEN RAISE EXCEPTION 'duplicate recovery event'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.app_error_observations WHERE kind='recovery' AND data->>'outcome'='page_rendered' AND data #>> '{diagnostics,request,httpStatus}'='503') THEN RAISE EXCEPTION 'recovery diagnostics missing'; END IF;
  IF (SELECT count(*) FROM public.app_errors)<>1 THEN RAISE EXCEPTION 'recovery created an incident'; END IF;
  IF (SELECT record->>'message' FROM public.app_errors WHERE reference=ref)<>'authoritative' THEN RAISE EXCEPTION 'recovery overwrote authoritative error'; END IF;
  FOR n IN 1..10 LOOP PERFORM public.record_error_recovery(ref,gen_random_uuid(),actor,e || jsonb_build_object('attemptId',gen_random_uuid(),'outcome','started')); END LOOP;
  IF public.record_error_recovery(ref,gen_random_uuid(),actor,e || '{"outcome":"started"}')<>'limited' THEN RAISE EXCEPTION 'unbounded recovery events'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN IF (SELECT count(*) FROM public.app_error_observations)<>0 THEN RAISE EXCEPTION 'member sees diagnostics'; END IF; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN IF (SELECT count(*) FROM public.app_error_observations)<>13 THEN RAISE EXCEPTION 'operator cannot see linked observations'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.record_error_recovery(text,uuid,uuid,jsonb)','execute') THEN RAISE EXCEPTION 'member can forge recovery through RPC'; END IF;
 IF has_function_privilege('anon','public.record_browser_error(jsonb,uuid,uuid,jsonb)','execute') THEN RAISE EXCEPTION 'anonymous can forge diagnostics'; END IF;
END $$;
SET LOCAL ROLE service_role;
UPDATE public.app_errors SET occurred_at=now()-interval '31 days';
SELECT public.prune_app_errors();
DO $$ DECLARE n integer; r jsonb; accepted boolean; BEGIN
 IF EXISTS(SELECT 1 FROM public.app_error_observations) THEN RAISE EXCEPTION 'pruning left diagnostic data behind'; END IF;
 FOR n IN 1..61 LOOP
  r:=jsonb_build_object('version',1,'event','application_error','source','browser','timestamp',now(),'reference','FL-temporary-'||gen_random_uuid(),'operation','browser.render','category','temporary','severity','error');
  accepted:=public.record_browser_error(r,'a0000000-0000-4000-8000-000000000002',gen_random_uuid(),'{"pageId":"11111111-1111-4111-8111-111111111111"}');
  IF (n<=60) IS DISTINCT FROM accepted THEN RAISE EXCEPTION 'browser diagnostic rate limit failed at %',n; END IF;
 END LOOP;
END $$;
RESET ROLE;
ROLLBACK;
