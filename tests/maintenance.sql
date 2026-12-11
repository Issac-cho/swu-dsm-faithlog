\set ON_ERROR_STOP on
-- Fresh, disposable local database only. Never run this bootstrap against Supabase.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
CREATE TABLE public.system_operators(user_id uuid PRIMARY KEY);
CREATE TABLE public.fixture(id integer);
CREATE TABLE public.private_fixture(id integer);
ALTER TABLE public.private_fixture ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.fixture, public.private_fixture TO anon, authenticated, service_role;
CREATE FUNCTION public.fixture_rpc() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ INSERT INTO public.fixture VALUES(99) $$;
GRANT EXECUTE ON FUNCTION public.fixture_rpc() TO anon, authenticated, service_role;
INSERT INTO auth.users VALUES('00000000-0000-4000-8000-000000000001',null,null),('00000000-0000-4000-8000-000000000002',null,null);
INSERT INTO public.system_operators VALUES('00000000-0000-4000-8000-000000000001');
\ir ../supabase/add_maintenance_mode.sql
\ir ../supabase/add_maintenance_mode.sql
CREATE FUNCTION pg_temp.blocked(sql text) RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN EXECUTE sql; RETURN false; EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM='서비스 점검 중입니다. 잠시 후 다시 이용해주세요.'; END $$;
SET ROLE authenticated;
INSERT INTO public.fixture VALUES(1);
RESET ROLE;
SELECT public.set_maintenance_mode('locked');
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ BEGIN
 ASSERT pg_temp.blocked('INSERT INTO public.fixture VALUES(2)'), 'locked operator insert';
 ASSERT pg_temp.blocked('UPDATE public.fixture SET id=3'), 'locked update';
 ASSERT pg_temp.blocked('DELETE FROM public.fixture'), 'locked delete';
 ASSERT pg_temp.blocked('TRUNCATE public.fixture'), 'locked truncate';
 ASSERT pg_temp.blocked('SELECT public.fixture_rpc()'), 'security definer bypass';
 ASSERT (SELECT count(*) FROM public.fixture)=1, 'reads preserved';
 BEGIN PERFORM public.set_maintenance_mode('off'); RAISE EXCEPTION 'mode change privilege leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.maintenance_state SET mode='off'; RAISE EXCEPTION 'control table privilege leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
DO $$ BEGIN ASSERT pg_temp.blocked('SELECT public.fixture_rpc()'), 'locked service role'; END $$;
RESET ROLE;
SELECT public.set_maintenance_mode('verify');
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000002"}',false);
SELECT set_config('request.headers','{"x-maintenance-operator":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ BEGIN
 ASSERT pg_temp.blocked('SELECT public.fixture_rpc()'), 'forged header';
 ASSERT NOT (public.maintenance_access()->>'operator')::boolean, 'ordinary operator status';
END $$;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
INSERT INTO public.fixture VALUES(4);
DO $$ BEGIN
 ASSERT (public.maintenance_access()->>'operator')::boolean, 'operator access';
 BEGIN INSERT INTO public.private_fixture VALUES(1); RAISE EXCEPTION 'RLS broadened'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
SELECT set_config('request.headers','{}',false);
DO $$ BEGIN ASSERT pg_temp.blocked('SELECT public.fixture_rpc()'), 'automatic service write'; END $$;
SELECT set_config('request.headers','{"x-maintenance-operator":"00000000-0000-4000-8000-000000000001"}',false);
SELECT public.fixture_rpc();
RESET ROLE;
UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='00000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ BEGIN ASSERT pg_temp.blocked('SELECT public.fixture_rpc()'), 'banned operator'; END $$;
RESET ROLE;
SELECT public.set_maintenance_mode('off');
SET ROLE authenticated;
SELECT public.fixture_rpc();
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname<>'maintenance_state' AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='maintenance_write_guard')), 'missing guard';
END $$;
SELECT 'maintenance SQL checks passed' AS result;
