-- Fresh isolated DB only. analytics.sql creates the minimal analytics schema.
\set ON_ERROR_STOP on
\ir analytics.sql
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
INSERT INTO auth.users(id) SELECT id FROM public.profiles;
CREATE TABLE public.fixture(id integer);
GRANT ALL ON public.fixture TO authenticated;
CREATE TABLE public.app_errors(marker text);
INSERT INTO public.app_errors VALUES('keep diagnostics');
\ir ../supabase/add_maintenance_mode.sql
\ir ../supabase/add_maintenance_analytics.sql
\ir ../supabase/add_maintenance_analytics.sql

DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.maintenance_analytics_periods)=1, 'seed duplicated';
  ASSERT (SELECT started_at='2026-12-11T16:00Z'::timestamptz AND ended_at='2026-12-11T17:20Z'::timestamptz
    FROM public.maintenance_analytics_periods WHERE id='20261212-0100-4000-8000-000000000001'), 'seed timezone';
END $$;
-- Fixed historical boundary: one person visits outside and inside, another only inside.
INSERT INTO public.usage_events(id,user_id,name,page,detail,created_at) VALUES
  (gen_random_uuid(),'00000000-0000-0000-0000-000000000001','page_view','/app/settings','','2026-12-12T00:59:59+09'),
  (gen_random_uuid(),'00000000-0000-0000-0000-000000000002','page_view','/app/settings','','2026-12-12T01:00:00+09'),
  (gen_random_uuid(),'00000000-0000-0000-0000-000000000001','page_view','/app/settings','','2026-12-12T02:19:59+09'),
  (gen_random_uuid(),'00000000-0000-0000-0000-000000000001','page_view','/app/settings','','2026-12-12T02:20:00+09');

-- Dynamic dates keep all metric and midnight tests useful after the historical seed ages out.
CREATE TABLE public.test_times AS SELECT
  (((now() AT TIME ZONE 'Asia/Seoul')::date - CASE
    WHEN (now() AT TIME ZONE 'Asia/Seoul')::date-2 = date '2026-12-12' THEN 3 ELSE 2 END
  )::timestamp AT TIME ZONE 'Asia/Seoul') AS t;
GRANT SELECT ON public.test_times TO authenticated;
INSERT INTO public.usage_events(id,user_id,name,page,detail,created_at)
SELECT gen_random_uuid(), '00000000-0000-0000-0000-000000000001',name,'/app/checklist',detail,t+delta
FROM public.test_times CROSS JOIN (VALUES
  ('page_view','',interval '-1 microsecond'),('page_view','',interval '0'),
  ('page_view','',interval '1 hour'),('page_view','',interval '2 hours'),
  ('check_complete','',interval '30 minutes'),('check_complete','',interval '3 hours'),
  ('save_failed','toggleRecord',interval '45 minutes'),('save_failed','toggleRecord',interval '4 hours')
) e(name,detail,delta);
INSERT INTO public.usage_events(id,user_id,name,page,detail,created_at)
SELECT gen_random_uuid(),'00000000-0000-0000-0000-000000000002','page_view','/app/checklist','',t+interval '1 hour'
FROM public.test_times;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
SELECT public.register_maintenance_period('10000000-0000-4000-8000-000000000001', t, t+interval '2 hours','midnight test') FROM public.test_times;
-- retry must be idempotent
SELECT public.register_maintenance_period('10000000-0000-4000-8000-000000000001', t, t+interval '2 hours','midnight test') FROM public.test_times;
RESET ROLE;
DO $$ DECLARE s jsonb; days integer; history_visible boolean; BEGIN
  FOREACH days IN ARRAY ARRAY[7,30,90] LOOP
    PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
    s:=public.get_usage_summary(days);
    history_visible := '2026-12-12T00:59:59+09'::timestamptz >=
      (((now() AT TIME ZONE 'Asia/Seoul')::date-(days-1))::timestamp AT TIME ZONE 'Asia/Seoul');
    ASSERT (s->>'maintenance_exclusions_applied')::boolean;
    ASSERT (s->>'views')::int=2+CASE WHEN history_visible THEN 2 ELSE 0 END, s::text;
    ASSERT (s->>'visitors')::int=1, 'inside-only visitor survived';
    ASSERT (s->>'failures')::int=1, 'failure not filtered';
    ASSERT (SELECT (x->>'count')::int=2 AND (x->>'visitors')::int=1 FROM jsonb_array_elements(s->'pages') x WHERE x->>'page'='/app/checklist');
    ASSERT (SELECT count(*)=2 FROM jsonb_array_elements(s->'actions')), 'action groups';
    ASSERT (SELECT bool_and((x->>'count')::int=1 AND (x->>'users')::int=1) FROM jsonb_array_elements(s->'actions') x), 'actions not filtered';
    ASSERT jsonb_array_length(s->'recent_failures')=1, 'recent failures not filtered';
    ASSERT (SELECT sum((x->>'views')::int) FROM jsonb_array_elements(s->'daily') x)=(s->>'views')::int, 'daily mismatch';
  END LOOP;
END $$;

GRANT SELECT ON public.test_times TO authenticated;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
SELECT public.register_maintenance_period('10000000-0000-4000-8000-000000000002', t,t+interval '2 hours','overlap') FROM public.test_times;
SELECT public.cancel_maintenance_period('10000000-0000-4000-8000-000000000001','correct window');
DO $$ BEGIN ASSERT (public.get_usage_summary(7)->>'visitors')::int=1, 'overlap cancelled twice'; END $$;
SELECT public.cancel_maintenance_period('10000000-0000-4000-8000-000000000002','restore');
DO $$ BEGIN ASSERT (public.get_usage_summary(7)->>'visitors')::int=2, 'cancel did not restore visitor'; END $$;
-- Cancel the seed; reinstallation must not reactivate it.
SELECT public.cancel_maintenance_period('20261212-0100-4000-8000-000000000001','seed preservation test');
RESET ROLE;
\ir ../supabase/add_maintenance_analytics.sql
DO $$ BEGIN ASSERT (SELECT cancelled_at IS NOT NULL FROM public.maintenance_analytics_periods WHERE id='20261212-0100-4000-8000-000000000001'); END $$;

-- SQL constraints, role checks and normal-mode-only writes.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN
  ASSERT NOT EXISTS(SELECT 1 FROM public.maintenance_analytics_periods), 'member read leak';
  BEGIN PERFORM public.list_maintenance_periods(7,1); RAISE EXCEPTION 'member RPC leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.register_maintenance_period(gen_random_uuid(),now()-interval '2 hours',now()-interval '1 hour','x'); RAISE EXCEPTION 'member insert leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.cancel_maintenance_period('10000000-0000-4000-8000-000000000001','x'); RAISE EXCEPTION 'member cancel leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.maintenance_analytics_periods SET reason='forged'; RAISE EXCEPTION 'direct update leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
  BEGIN PERFORM public.register_maintenance_period(gen_random_uuid(),now(),now()+interval '1 hour','future'); RAISE EXCEPTION 'future accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='future accepted' THEN RAISE; END IF; END;
  BEGIN PERFORM public.register_maintenance_period(gen_random_uuid(),now(),now()-interval '1 hour','reverse'); RAISE EXCEPTION 'reverse accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='reverse accepted' THEN RAISE; END IF; END;
  BEGIN PERFORM public.register_maintenance_period(gen_random_uuid(),now()-interval '2 hours',now()-interval '1 hour',' '); RAISE EXCEPTION 'empty reason accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='empty reason accepted' THEN RAISE; END IF; END;
END $$;
RESET ROLE;

-- Start / verify / locked / off; raw UPDATEs and the existing function share the same hook.
SELECT public.set_maintenance_mode('locked');
DO $$ BEGIN
  ASSERT (SELECT count(*)=1 FROM public.maintenance_analytics_periods WHERE ended_at IS NULL), 'missing open';
  BEGIN INSERT INTO public.fixture VALUES(1); RAISE EXCEPTION 'freeze escaped'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '서비스 점검 중입니다. 잠시 후 다시 이용해주세요.' THEN RAISE; END IF; END;
END $$;
-- Reinstall both migrations while locked; internal history must not hit the write guard.
\ir ../supabase/add_maintenance_mode.sql
\ir ../supabase/add_maintenance_analytics.sql
SELECT public.set_maintenance_mode('locked');
UPDATE public.maintenance_state SET mode='verify' WHERE id;
SELECT public.set_maintenance_mode('locked');
DO $$ BEGIN ASSERT (SELECT count(*)=1 FROM public.maintenance_analytics_periods WHERE source='automatic'), 'split session'; END $$;
SELECT public.set_maintenance_mode('off');
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM public.maintenance_analytics_periods WHERE ended_at IS NULL); END $$;
SELECT public.set_maintenance_mode('verify');
SELECT public.set_maintenance_mode('off');
DO $$ BEGIN ASSERT (SELECT count(*)=2 FROM public.maintenance_analytics_periods WHERE source='automatic'); END $$;

-- Open-window aggregation including real writes admitted in verify.
SELECT public.set_maintenance_mode('verify');
INSERT INTO public.usage_events(id,user_id,name,page,detail)
VALUES(gen_random_uuid(),'00000000-0000-0000-0000-000000000003','page_view','/app/dashboard','');
DO $$ BEGIN
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
  ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.get_usage_summary(7)->'pages') p WHERE p->>'page'='/app/dashboard'), 'open period included';
  ASSERT (public.list_maintenance_periods(7,1)->>'ongoing')::boolean;
  ASSERT (public.get_usage_summary(7)->>'maintenance_ongoing')::boolean;
  BEGIN PERFORM public.cancel_maintenance_period((SELECT id FROM public.maintenance_analytics_periods WHERE ended_at IS NULL),'x'); RAISE EXCEPTION 'open cancel accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='open cancel accepted' THEN RAISE; END IF; END;
END $$;
SELECT public.set_maintenance_mode('off');

-- Failed history persistence must roll back mode and history as a unit.
CREATE FUNCTION public.test_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test persistence failure'; END $$;
CREATE TRIGGER test_history_failure BEFORE INSERT ON public.maintenance_analytics_periods FOR EACH ROW EXECUTE FUNCTION public.test_history_failure();
DO $$ BEGIN
  BEGIN PERFORM public.set_maintenance_mode('locked'); RAISE EXCEPTION 'failure bypass'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'test persistence failure' THEN RAISE; END IF; END;
  ASSERT (SELECT mode='off' FROM public.maintenance_state WHERE id), 'mode escaped rollback';
  ASSERT NOT EXISTS(SELECT 1 FROM public.maintenance_analytics_periods WHERE ended_at IS NULL), 'history escaped rollback';
END $$;
DROP TRIGGER test_history_failure ON public.maintenance_analytics_periods;
DROP FUNCTION public.test_history_failure();
SELECT public.set_maintenance_mode('verify');
CREATE FUNCTION public.test_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test persistence failure'; END $$;
CREATE TRIGGER test_history_failure BEFORE UPDATE ON public.maintenance_analytics_periods FOR EACH ROW EXECUTE FUNCTION public.test_history_failure();
DO $$ BEGIN
  BEGIN PERFORM public.set_maintenance_mode('off'); RAISE EXCEPTION 'close failure bypass'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'test persistence failure' THEN RAISE; END IF; END;
  ASSERT (SELECT mode='verify' FROM public.maintenance_state WHERE id), 'close escaped rollback';
  ASSERT (SELECT count(*)=1 FROM public.maintenance_analytics_periods WHERE ended_at IS NULL), 'open history lost';
END $$;
DROP TRIGGER test_history_failure ON public.maintenance_analytics_periods;
DROP FUNCTION public.test_history_failure();
SELECT public.set_maintenance_mode('off');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.usage_events)=14, 'raw events changed';
  ASSERT (SELECT count(*)=1 AND min(marker)='keep diagnostics' FROM public.app_errors), 'diagnostic history changed';
END $$;
BEGIN;
DELETE FROM public.system_operators WHERE user_id='00000000-0000-0000-0000-000000000003';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
DO $$ BEGIN
  ASSERT NOT EXISTS(SELECT 1 FROM public.maintenance_analytics_periods), 'revoked operator read';
  BEGIN PERFORM public.cancel_maintenance_period('20261212-0100-4000-8000-000000000001','revoked'); RAISE EXCEPTION 'revoked operator write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS maintenance analytics historical window, boundaries, metrics, cancellation, permissions, transitions and rollback' AS result;
