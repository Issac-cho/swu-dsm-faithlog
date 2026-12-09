-- Fresh isolated database only; never run on an operational database.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,banned boolean DEFAULT false);
CREATE FUNCTION public.notification_account_active(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=uid AND NOT banned) $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
CREATE TABLE public.system_operators(user_id uuid PRIMARY KEY);
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.system_operators WHERE user_id=uid) $$;
CREATE TABLE public.push_devices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES auth.users(id),endpoint text,keys jsonb,active boolean DEFAULT true,updated_at timestamptz DEFAULT now());
\ir ../supabase/add_error_records.sql
\ir ../supabase/add_error_alerts.sql
\ir ../supabase/add_error_alerts.sql
CREATE FUNCTION public.assert_alert(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',msg; END IF; END $$;
CREATE FUNCTION public.test_error(op text,src text DEFAULT 'action',cat text DEFAULT 'temporary',code text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE ref text:='FL-temporary-'||gen_random_uuid(); BEGIN
 PERFORM public.record_app_error(jsonb_build_object('version',1,'event','application_error','reference',ref,'timestamp',now(),'source',src,'category',cat,
 'severity',CASE WHEN cat IN ('temporary','configuration','unexpected') THEN 'error' ELSE 'warning' END,'operation',op,'code',code),
 CASE WHEN src='browser' THEN '10000000-0000-4000-8000-000000000002'::uuid END);
 -- The surrounding test transaction freezes now(); make first-receipt due without sleeping.
 UPDATE public.error_alert_members SET received_at=now()-interval '1 second' WHERE reference=ref;
 RETURN ref;
END $$;
BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO public.system_operators VALUES('10000000-0000-4000-8000-000000000001');
INSERT INTO public.push_devices(user_id,endpoint,keys) VALUES('10000000-0000-4000-8000-000000000001','https://example.test/push','{}');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 BEGIN PERFORM public.set_error_alert_preference(true); RAISE EXCEPTION 'member opt-in'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'운영자 권한이 필요합니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.error_alert_status(); RAISE EXCEPTION 'member status'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'운영자 권한이 필요합니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.claim_error_alert(); RAISE EXCEPTION 'member claim'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM public.error_alert_deliveries; RAISE EXCEPTION 'member raw read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
SELECT public.set_error_alert_preference(true);
RESET ROLE;
UPDATE public.error_alert_preferences SET enabled_at=now()-interval '1 hour';
DO $$ DECLARE ref text; r jsonb; j jsonb; BEGIN
 PERFORM public.test_error('normal','action','validation');
 PERFORM public.test_error('browser.action','browser','temporary','offline');
 PERFORM public.test_error('errorAlerts.send');
 PERFORM public.assert_alert((SELECT count(*)=0 FROM public.error_alert_members),'normal and monitoring failures excluded');
 ref:=public.test_error('claimPerfectWeekBonus','action','configuration','42501');
 SELECT record INTO r FROM public.app_errors WHERE reference=ref;
 PERFORM public.record_app_error(r || '{"source":"browser","operation":"browser.action"}'::jsonb,'10000000-0000-4000-8000-000000000002');
 PERFORM public.assert_alert((SELECT count(*)=1 FROM public.error_alert_members),'same reference counted once');
 PERFORM public.enqueue_error_alerts(); PERFORM public.enqueue_error_alerts();
 PERFORM public.assert_alert((SELECT count(*)=1 FROM public.error_alert_rounds),'first round once');
 j:=public.claim_error_alert(); PERFORM public.assert_alert(j IS NOT NULL,'claim first');
 PERFORM public.assert_alert(public.claim_error_alert() IS NULL,'no duplicate concurrent claim');
 PERFORM public.finish_error_alert((j->>'id')::uuid,gen_random_uuid(),'accepted');
 PERFORM public.assert_alert((SELECT state='sending' FROM public.error_alert_deliveries WHERE id=(j->>'id')::uuid),'wrong token ignored');
 PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'retry','503');
 PERFORM public.assert_alert(public.claim_error_alert() IS NULL,'retry waits');
 UPDATE public.error_alert_deliveries SET next_attempt_at=now()-interval '1 second';
 j:=public.claim_error_alert(); PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'accepted');
 PERFORM public.test_error('claimPerfectWeekBonus','action','configuration','42501');
 UPDATE public.error_alert_groups SET bucket=now()-interval '11 minutes';
 PERFORM public.enqueue_error_alerts();
 PERFORM public.assert_alert((SELECT count(*)=2 FROM public.error_alert_rounds),'one repeat summary');
 j:=public.claim_error_alert(); PERFORM public.assert_alert(j->>'phase'='summary' AND (j->>'occurrences')::int=2,'summary count');
 PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'unknown','transport_unknown');
 PERFORM public.assert_alert(public.claim_error_alert() IS NULL,'unknown never auto-retried');
END $$;
-- Browser-first observations upgrade before dispatch, including after a first browser round is already queued.
DO $$ DECLARE ref text; r jsonb; BEGIN
 ref:=public.test_error('browser.action','browser');
 PERFORM public.enqueue_error_alerts();
 PERFORM public.assert_alert(NOT EXISTS(SELECT 1 FROM public.error_alert_rounds r JOIN public.error_alert_members m ON m.group_id=r.group_id WHERE m.reference=ref),'browser grace');
 SELECT record INTO r FROM public.app_errors WHERE reference=ref;
 PERFORM public.record_app_error(r || '{"source":"action","operation":"saveReflection"}'::jsonb);
 PERFORM public.assert_alert((SELECT NOT g.browser FROM public.error_alert_groups g JOIN public.error_alert_members m ON m.group_id=g.id WHERE m.reference=ref),'server upgrade authoritative');
 PERFORM public.enqueue_error_alerts();
 PERFORM public.assert_alert((SELECT count(*)=1 FROM public.error_alert_rounds WHERE reference=ref),'upgrade only one round');
END $$;
-- Revoke before dispatch, re-opt in, device reassignment, lease expiry and TTL.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
SELECT public.set_error_alert_preference(false);
SELECT public.assert_alert(public.claim_error_alert() IS NULL,'revoked pending cancelled');
SELECT public.set_error_alert_preference(true);
UPDATE public.error_alert_preferences SET enabled_at=now()-interval '10 seconds';
SELECT public.test_error('device-reassigned');
SELECT public.enqueue_error_alerts();
UPDATE public.push_devices SET user_id='10000000-0000-4000-8000-000000000002';
SELECT public.assert_alert(public.claim_error_alert() IS NULL,'cannot send to new device owner');
UPDATE public.push_devices SET user_id='10000000-0000-4000-8000-000000000001',updated_at=clock_timestamp();
SELECT public.test_error('lease'); SELECT public.enqueue_error_alerts(); SELECT public.claim_error_alert();
UPDATE public.error_alert_deliveries SET claimed_at=now()-interval '2 minutes' WHERE state='sending';
SELECT public.enqueue_error_alerts();
SELECT public.assert_alert(EXISTS(SELECT 1 FROM public.error_alert_deliveries WHERE state='unknown' AND code='lease_expired'),'uncertain crashed send not retried');
SELECT public.test_error('expired'); SELECT public.enqueue_error_alerts();
UPDATE public.error_alert_rounds SET expires_at=now()-interval '1 second';
SELECT public.assert_alert(public.claim_error_alert() IS NULL,'expired not dispatched');
-- Per-account quota counts rounds, not devices, and browser quota cannot consume every server slot.
TRUNCATE public.error_alert_groups CASCADE;
DO $$ DECLARE i int; j jsonb; BEGIN
 FOR i IN 1..21 LOOP
  PERFORM public.test_error('quota-'||i); PERFORM public.enqueue_error_alerts(); j:=public.claim_error_alert();
  IF i<=20 THEN
   PERFORM public.assert_alert(j IS NOT NULL,'server quota allowed');
   PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'accepted');
  ELSE PERFORM public.assert_alert(j IS NULL,'server quota limited'); END IF;
 END LOOP;
 PERFORM public.assert_alert((SELECT count(*)=1 FROM public.error_alert_rounds WHERE state='limited'),'limited stored');
END $$;
TRUNCATE public.error_alert_groups CASCADE;
UPDATE public.error_alert_preferences SET enabled_at=now()-interval '1 hour';
DO $$ DECLARE label text; j jsonb; i integer:=0; BEGIN
 FOREACH label IN ARRAY ARRAY['TypeError','ReferenceError','SyntaxError','ChunkLoadError'] LOOP
  i:=i+1;
  PERFORM public.test_error('browser.runtime','browser','unexpected',label);
  UPDATE public.error_alert_members SET received_at=now()-interval '3 minutes';
  PERFORM public.enqueue_error_alerts(); j:=public.claim_error_alert();
  IF i<=3 THEN
   PERFORM public.assert_alert(j IS NOT NULL AND (j->>'browser')::boolean,'browser quota allowed after grace');
   PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'accepted');
  ELSE PERFORM public.assert_alert(j IS NULL,'browser quota limited'); END IF;
 END LOOP;
 PERFORM public.test_error('server-after-browser-storm'); PERFORM public.enqueue_error_alerts(); j:=public.claim_error_alert();
 PERFORM public.assert_alert(j IS NOT NULL AND NOT (j->>'browser')::boolean,'browser cannot consume server budget');
 PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'retry','503');
 UPDATE public.error_alert_deliveries SET next_attempt_at=now()-interval '1 second' WHERE state='pending';
 j:=public.claim_error_alert(); PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'retry','503');
 UPDATE public.error_alert_deliveries SET next_attempt_at=now()-interval '1 second' WHERE state='pending';
 j:=public.claim_error_alert(); PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'retry','503');
 PERFORM public.assert_alert(public.claim_error_alert() IS NULL,'max three attempts');
END $$;
SELECT public.test_error('banned-account'); SELECT public.enqueue_error_alerts();
UPDATE auth.users SET banned=true WHERE id='10000000-0000-4000-8000-000000000001';
SELECT public.assert_alert(public.claim_error_alert() IS NULL,'banned operator cannot receive');
UPDATE auth.users SET banned=false;
-- Capturing a monitoring failure must never abort the original error insert.
CREATE OR REPLACE FUNCTION public.break_alert_capture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$;
CREATE TRIGGER break_alert_capture BEFORE INSERT ON public.error_alert_groups FOR EACH ROW EXECUTE FUNCTION public.break_alert_capture();
SELECT public.test_error('capture-failure');
SELECT public.assert_alert(EXISTS(SELECT 1 FROM public.app_errors WHERE record->>'operation'='capture-failure'),'original error survives alert failure');
DROP TRIGGER break_alert_capture ON public.error_alert_groups;
DELETE FROM public.system_operators;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.error_alert_status(); RAISE EXCEPTION 'revoked operator read'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'운영자 권한이 필요합니다.' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
ROLLBACK;
