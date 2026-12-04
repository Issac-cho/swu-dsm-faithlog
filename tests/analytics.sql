-- Run only against a fresh, isolated local test database.
\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
CREATE TABLE public.profiles(id uuid PRIMARY KEY);
CREATE TABLE public.system_operators(user_id uuid PRIMARY KEY);
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.system_operators WHERE user_id = uid);
$$;
INSERT INTO public.profiles VALUES
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000003');
INSERT INTO public.system_operators VALUES ('00000000-0000-0000-0000-000000000003');
COMMIT;
\ir ../supabase/add_usage_analytics.sql

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
DO $$ BEGIN
  -- Reproduce the old API's failure for an ordinary member.
  BEGIN
    INSERT INTO public.usage_events(id, user_id, name, page, detail)
    VALUES (gen_random_uuid(), auth.uid(), 'page_view', '/app/checklist', '')
    ON CONFLICT (id) DO NOTHING;
    RAISE EXCEPTION 'Expected the old upsert to fail';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
-- The API must use a plain INSERT without RETURNING or ON CONFLICT.
INSERT INTO public.usage_events(id, user_id, name, page, detail) VALUES
  (gen_random_uuid(), auth.uid(), 'page_view', '/app/checklist', ''),
  (gen_random_uuid(), auth.uid(), 'page_view', '/app/checklist', '');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.usage_events) THEN
    RAISE EXCEPTION 'Members must not read analytics';
  END IF;
  BEGIN
    INSERT INTO public.usage_events(id, user_id, name, page, detail)
    VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000000002', 'page_view', '/app/checklist', '');
    RAISE EXCEPTION 'Expected forged identity to fail';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_usage_summary(7);
    RAISE EXCEPTION 'Members must not read summaries';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> '시스템 운영자 권한이 없습니다.' THEN RAISE; END IF;
  END;
END $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
INSERT INTO public.usage_events(id, user_id, name, page, detail)
VALUES (gen_random_uuid(), auth.uid(), 'page_view', '/app/checklist', '');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
DO $$ DECLARE summary jsonb; period integer; BEGIN
  FOREACH period IN ARRAY ARRAY[7, 30, 90] LOOP
    summary := public.get_usage_summary(period);
    IF (summary->>'visitors')::int <> 2 OR (summary->>'views')::int <> 3
      OR (summary->'pages'->0->>'visitors')::int <> 2
      OR (summary->'daily'->0->>'visitors')::int <> 2 THEN
      RAISE EXCEPTION 'Incorrect visitor summary: %', summary;
    END IF;
  END LOOP;
END $$;
ROLLBACK;
