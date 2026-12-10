-- Isolated local database only. This creates test auth/core tables, never use in production.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text);
CREATE TABLE public.communities(id uuid PRIMARY KEY,name text);
CREATE TABLE public.community_memberships(user_id uuid,community_id uuid,role text);
CREATE TABLE public.system_operators(user_id uuid PRIMARY KEY);
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.system_operators WHERE user_id=uid) $$;
CREATE FUNCTION public.notification_account_active(uid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=uid) $$;
CREATE TABLE public.push_devices(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),endpoint text,keys jsonb,active boolean DEFAULT true);
\ir ../supabase/add_operator_contact.sql
\ir ../supabase/add_operator_post_reads.sql
\ir ../supabase/add_operator_post_reads.sql
CREATE FUNCTION public.assert_reads(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',msg; END IF; END $$;
BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO public.system_operators VALUES('10000000-0000-4000-8000-000000000001');
INSERT INTO public.operator_posts(id,kind,title,body,state,published_at) VALUES
 ('20000000-0000-4000-8000-000000000001','update','update','body','published',now()-interval '10 days'),
 ('20000000-0000-4000-8000-000000000002','update','update2','body','published',now()),
 ('20000000-0000-4000-8000-000000000003','notice','notice','body','published',now()),
 ('20000000-0000-4000-8000-000000000004','notice','draft','private','draft',null),
 ('20000000-0000-4000-8000-000000000005','notice','hidden','private','hidden',now());
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM public.operator_post_unread_status(); RAISE EXCEPTION 'anonymous status'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.mark_operator_post_read('20000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'anonymous read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=3,'all existing published posts count for a new account');
SELECT public.mark_operator_post_read('20000000-0000-4000-8000-000000000001');
SELECT public.mark_operator_post_read('20000000-0000-4000-8000-000000000001');
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=2,'repeated acknowledgement decrements once');
SELECT public.assert_reads((SELECT count(*) FROM public.operator_post_reads)=1,'one own read record');
DO $$ BEGIN
 BEGIN PERFORM public.mark_operator_post_read('20000000-0000-4000-8000-000000000004'); RAISE EXCEPTION 'draft read'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'현재 볼 수 없는 공지입니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mark_operator_post_read('20000000-0000-4000-8000-000000000005'); RAISE EXCEPTION 'hidden read'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'현재 볼 수 없는 공지입니다.' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mark_operator_post_read(gen_random_uuid()); RAISE EXCEPTION 'unknown ID read'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'현재 볼 수 없는 공지입니다.' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.operator_post_reads VALUES('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002',now()); RAISE EXCEPTION 'forged identity write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=3,'operator editor does not implicitly read');
SELECT public.assert_reads((SELECT count(*) FROM public.operator_post_reads)=0,'cannot read another account history');
RESET ROLE;
UPDATE public.operator_posts SET title='edited',body='edited',updated_at=clock_timestamp() WHERE id='20000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=2,'same-ID edit preserves read');
RESET ROLE;
UPDATE public.operator_posts SET state='hidden' WHERE id='20000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=1,'hidden unread excluded');
RESET ROLE;
UPDATE public.operator_posts SET state='published' WHERE id='20000000-0000-4000-8000-000000000002';
UPDATE public.operator_posts SET state='hidden' WHERE id='20000000-0000-4000-8000-000000000001';
UPDATE public.operator_posts SET state='published' WHERE id='20000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=2,'republish preserves read and unread separately');
SELECT public.mark_operator_post_read('20000000-0000-4000-8000-000000000002');
SELECT public.mark_operator_post_read('20000000-0000-4000-8000-000000000003');
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=0,'last read gives real zero');
RESET ROLE;
INSERT INTO public.operator_posts(kind,title,body,state,published_at) SELECT 'update','more'||n,'body','published',now() FROM generate_series(1,105) n;
SET LOCAL ROLE authenticated;
SELECT public.assert_reads((public.operator_post_unread_status()->>'count')::int=105,'count spans every list page');
SELECT public.assert_reads(jsonb_array_length(public.operator_post_unread_status()->'unreadIds')=105,'row markers match full count');
RESET ROLE;
DELETE FROM public.operator_posts WHERE id='20000000-0000-4000-8000-000000000001';
SELECT public.assert_reads(NOT EXISTS(SELECT 1 FROM public.operator_post_reads WHERE post_id='20000000-0000-4000-8000-000000000001'),'deleted post cleans read records');
ROLLBACK;
