-- Run in an empty disposable local PostgreSQL database.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;
CREATE TABLE public.communities(id uuid PRIMARY KEY);
CREATE TABLE public.profiles(id uuid PRIMARY KEY, name text);
CREATE TABLE public.community_memberships(community_id uuid REFERENCES public.communities, user_id uuid REFERENCES public.profiles, role text);
CREATE TABLE public.community_modules(community_id uuid PRIMARY KEY REFERENCES public.communities, enabled_modules text[] NOT NULL DEFAULT '{}', talent_enabled_at timestamptz, updated_at timestamptz);
CREATE FUNCTION public.module_community_member(c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=c AND user_id=auth.uid()) $$;
CREATE FUNCTION public.module_community_admin(c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=c AND user_id=auth.uid() AND role IN ('admin','sub_admin')) $$;
CREATE FUNCTION public.community_module_enabled(c uuid,m text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.community_modules WHERE community_id=c AND m=ANY(enabled_modules)) $$;
CREATE TABLE public.frozen_communities(id uuid PRIMARY KEY);
CREATE FUNCTION public.closure_writable(c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT NOT EXISTS(SELECT 1 FROM public.frozen_communities WHERE id=c) $$;
CREATE FUNCTION public.seed_module_checklist(uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
CREATE FUNCTION public.seed_module_talent(uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
CREATE FUNCTION public.install_community_closure_guards() RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
CREATE FUNCTION public.install_maintenance_guards() RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
INSERT INTO public.communities VALUES ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000000011','관리자'),('00000000-0000-0000-0000-000000000012','작성자'),('00000000-0000-0000-0000-000000000013','참여자'),('00000000-0000-0000-0000-000000000014','외부 회원');
INSERT INTO public.community_memberships VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','sub_admin'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013','member'),
('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000014','admin');
\ir ../supabase/add_intercession.sql
\set c '00000000-0000-0000-0000-000000000001'
\set r '00000000-0000-0000-0000-000000000021'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',false);
SELECT public.set_community_modules(:'c',ARRAY['intercession']);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',false);
SELECT public.mutate_intercession(:'c',:'r','create','기도 부탁드립니다.');
SELECT public.mutate_intercession(:'c',:'r','create','기도 부탁드립니다.');
DO $$ DECLARE c uuid:='00000000-0000-0000-0000-000000000001'; r uuid:='00000000-0000-0000-0000-000000000021'; BEGIN
 IF (SELECT count(*) FROM public.list_intercession(c)) <> 1 OR NOT (SELECT own AND author_name='작성자' FROM public.list_intercession(c)) THEN RAISE EXCEPTION 'Author or retry mismatch'; END IF;
 BEGIN PERFORM public.mutate_intercession(c,r,'participate',NULL,true); RAISE EXCEPTION 'Own participation allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '변경 권한이 없습니다.' THEN RAISE; END IF; END;
END $$;
SELECT public.mutate_intercession(:'c',:'r','edit','수정한 기도제목');
DO $$ BEGIN IF NOT (SELECT body='수정한 기도제목' FROM public.list_intercession('00000000-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'Own edit failed'; END IF; END $$;
SELECT public.mutate_intercession(:'c','00000000-0000-0000-0000-000000000022','create','삭제할 글');
SELECT public.mutate_intercession(:'c','00000000-0000-0000-0000-000000000022','delete');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000013',false);
SELECT public.mutate_intercession(:'c',:'r','participate',NULL,true);
SELECT public.mutate_intercession(:'c',:'r','participate',NULL,true);
DO $$ DECLARE c uuid:='00000000-0000-0000-0000-000000000001'; r uuid:='00000000-0000-0000-0000-000000000021'; BEGIN
 IF NOT (SELECT participated AND participant_count=1 AND NOT own FROM public.list_intercession(c)) THEN RAISE EXCEPTION 'Participation count mismatch'; END IF;
 BEGIN PERFORM public.mutate_intercession(c,r,'edit','bad'); RAISE EXCEPTION 'Foreign edit allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '변경 권한이 없습니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mutate_intercession(c,r,'delete'); RAISE EXCEPTION 'Foreign delete allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '변경 권한이 없습니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM * FROM public.intercession_participants; RAISE EXCEPTION 'Participant identities leaked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.mutate_intercession(:'c',:'r','participate',NULL,false);
DO $$ BEGIN IF NOT (SELECT NOT participated AND participant_count=0 FROM public.list_intercession('00000000-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'Cancellation failed'; END IF; END $$;
SELECT public.mutate_intercession(:'c',:'r','participate',NULL,true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000014',false);
DO $$ DECLARE c uuid:='00000000-0000-0000-0000-000000000001'; r uuid:='00000000-0000-0000-0000-000000000021'; BEGIN
 BEGIN PERFORM * FROM public.list_intercession(c); RAISE EXCEPTION 'Foreign read allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '공동체 접근 권한이 없습니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mutate_intercession(c,r,'delete'); RAISE EXCEPTION 'Foreign write allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '공동체 접근 권한이 없습니다.' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',false);
SELECT public.set_community_modules(:'c','{}');
DO $$ BEGIN
 BEGIN PERFORM * FROM public.list_intercession('00000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'Disabled read allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '공동체 접근 권한이 없습니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mutate_intercession('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','delete'); RAISE EXCEPTION 'Disabled delete allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '공동체에서 이 기능의 사용을 중지했습니다.' THEN RAISE; END IF; END;
END $$;
SELECT public.set_community_modules(:'c',ARRAY['intercession']);
DO $$ BEGIN IF NOT (SELECT participant_count=1 FROM public.list_intercession('00000000-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'Data lost after reactivation'; END IF; END $$;
RESET ROLE;
INSERT INTO public.frozen_communities VALUES (:'c');
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.mutate_intercession('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','delete'); RAISE EXCEPTION 'Frozen delete allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '공동체 폐쇄 절차가 진행 중이므로 변경할 수 없습니다.' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DELETE FROM public.frozen_communities;
SET ROLE authenticated;
SELECT public.mutate_intercession(:'c',:'r','delete');
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.list_intercession('00000000-0000-0000-0000-000000000001')) THEN RAISE EXCEPTION 'Deleted request still visible'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.intercession_participants) THEN RAISE EXCEPTION 'Participation orphan'; END IF; END $$;
DO $$ BEGIN
 IF has_function_privilege('anon','public.list_intercession(uuid,integer)','EXECUTE') OR has_function_privilege('anon','public.mutate_intercession(uuid,uuid,text,text,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Anonymous access granted'; END IF;
END $$;
SELECT 'intercession SQL checks passed' AS result;
