-- Run only in a fresh disposable local database with psql -v ON_ERROR_STOP=1 -f tests/community-themes.sql.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
CREATE TABLE public.communities(id uuid PRIMARY KEY);
CREATE TABLE public.community_memberships(community_id uuid REFERENCES public.communities, user_id uuid, role text);
CREATE TABLE public.system_operators(user_id uuid PRIMARY KEY);
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.system_operators WHERE user_id = uid);
$$;
ALTER TABLE public.community_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_membership ON public.community_memberships FOR SELECT TO authenticated USING(user_id = auth.uid());
GRANT SELECT ON public.community_memberships TO authenticated;

INSERT INTO public.communities VALUES
  ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.community_memberships VALUES
  ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin'),
  ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','sub_admin'),
  ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013','member'),
  ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000014','admin');
INSERT INTO public.system_operators VALUES ('00000000-0000-0000-0000-000000000015');

\ir ../supabase/add_community_themes.sql

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',false);
SELECT public.set_community_theme('00000000-0000-0000-0000-000000000001','blue');
DO $$ BEGIN
  IF (SELECT theme FROM public.community_themes) <> 'blue' THEN RAISE EXCEPTION 'Admin save failed'; END IF;
  BEGIN
    PERFORM public.set_community_theme('00000000-0000-0000-0000-000000000002','orange');
    RAISE EXCEPTION 'Expected foreign community denial';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '관리자 권한이 없습니다.' THEN RAISE; END IF;
  END;
END $$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',false);
DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['pink','blue','green','purple','orange'] LOOP
    PERFORM public.set_community_theme('00000000-0000-0000-0000-000000000001',name);
  END LOOP;
  IF (SELECT count(*) FROM public.community_themes) <> 1 THEN RAISE EXCEPTION 'Duplicate setting'; END IF;
  BEGIN
    PERFORM public.set_community_theme('00000000-0000-0000-0000-000000000001','blue; CSS');
    RAISE EXCEPTION 'Expected validation';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '올바른 테마를 선택해주세요.' THEN RAISE; END IF;
  END;
END $$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000013',false);
DO $$ BEGIN
  IF (SELECT theme FROM public.community_themes) <> 'orange' THEN RAISE EXCEPTION 'Member read failed'; END IF;
  BEGIN
    PERFORM public.set_community_theme('00000000-0000-0000-0000-000000000001','blue');
    RAISE EXCEPTION 'Expected member write denial';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '관리자 권한이 없습니다.' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.community_themes SET theme = 'blue';
    RAISE EXCEPTION 'Expected direct write denial';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000014',false);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.community_themes) THEN RAISE EXCEPTION 'Foreign theme leaked'; END IF;
END $$;
SELECT public.set_community_theme('00000000-0000-0000-0000-000000000002','green');

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000015',false);
SELECT public.set_community_theme('00000000-0000-0000-0000-000000000002','purple');
DO $$ BEGIN
  IF (SELECT count(*) FROM public.community_themes) <> 2 THEN RAISE EXCEPTION 'Operator read failed'; END IF;
  IF (SELECT theme FROM public.community_themes WHERE community_id='00000000-0000-0000-0000-000000000001') <> 'orange'
    THEN RAISE EXCEPTION 'Unrelated theme overwritten'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF has_function_privilege('anon','public.set_community_theme(uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'Anonymous execute granted'; END IF;
END $$;

-- Reapplying the migration must preserve settings.
\ir ../supabase/add_community_themes.sql
DO $$ BEGIN
  IF (SELECT count(*) FROM public.community_themes) <> 2 THEN RAISE EXCEPTION 'Settings lost on reapply'; END IF;
  IF (SELECT theme FROM public.community_themes WHERE community_id='00000000-0000-0000-0000-000000000002') <> 'purple'
    THEN RAISE EXCEPTION 'Reapply changed theme'; END IF;
END $$;
SELECT 'community theme SQL checks passed' AS result;
