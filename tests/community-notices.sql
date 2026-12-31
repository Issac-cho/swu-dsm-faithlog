\set ON_ERROR_STOP on
-- Run against a disposable local database after prior migrations.
INSERT INTO public.community_dashboard_layouts(community_id,cards) VALUES ('00000000-0000-0000-0000-000000000001','[{"id":"commitment","visible":true},{"id":"today","visible":false},{"id":"weekly","visible":true},{"id":"ranking","visible":true},{"id":"cell","visible":false},{"id":"shepherd","visible":false},{"id":"directory","visible":false}]');
\ir ../supabase/add_community_notices.sql
DO $$ BEGIN
 IF NOT (SELECT cards->0 = '{"id":"notice","visible":true}'::jsonb AND cards->1 = '{"id":"commitment","visible":true}'::jsonb FROM public.community_dashboard_layouts) THEN RAISE EXCEPTION 'layout migration lost order'; END IF;
 IF public.community_module_enabled('00000000-0000-0000-0000-000000000001','notice') THEN RAISE EXCEPTION 'notice enabled by default'; END IF;
END $$;
INSERT INTO public.profiles(id,name) VALUES ('00000000-0000-0000-0000-000000000021','admin'),('00000000-0000-0000-0000-000000000022','member'),('00000000-0000-0000-0000-000000000023','outsider'),('00000000-0000-0000-0000-000000000024','sub admin'),('00000000-0000-0000-0000-000000000025','operator');
INSERT INTO public.system_operators VALUES ('00000000-0000-0000-0000-000000000025');
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','admin'),('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000022','member'),('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000024','sub_admin');
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000021',true);
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['notice']);
SELECT public.set_community_notice('00000000-0000-0000-0000-000000000001',E'Welcome\nTogether');
SELECT public.set_community_dashboard_layout('00000000-0000-0000-0000-000000000001',(SELECT (cards - 0) || '[{"id":"notice","visible":false}]'::jsonb FROM public.community_dashboard_layouts));
DO $$ BEGIN
 BEGIN PERFORM public.set_community_notice('00000000-0000-0000-0000-000000000001',repeat('a',301)); RAISE EXCEPTION 'invalid body accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='invalid body accepted' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000022',true);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.community_notices WHERE body=E'Welcome\nTogether') THEN RAISE EXCEPTION 'member cannot read'; END IF;
 BEGIN PERFORM public.set_community_notice('00000000-0000-0000-0000-000000000001','forbidden'); RAISE EXCEPTION 'member wrote'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='member wrote' THEN RAISE; END IF; END;
 BEGIN UPDATE public.community_notices SET body='forbidden'; RAISE EXCEPTION 'direct write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000023',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.community_notices) THEN RAISE EXCEPTION 'outsider read'; END IF;
 BEGIN PERFORM public.set_community_notice('00000000-0000-0000-0000-000000000001','forbidden'); RAISE EXCEPTION 'outsider wrote'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='outsider wrote' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000024',true);
SELECT public.set_community_notice('00000000-0000-0000-0000-000000000001','updated');
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001','{}');
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.community_notices) THEN RAISE EXCEPTION 'disabled notice readable'; END IF;
 BEGIN PERFORM public.set_community_notice('00000000-0000-0000-0000-000000000001','forbidden'); RAISE EXCEPTION 'disabled write accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='disabled write accepted' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000025',true);
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['notice']);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.community_notices WHERE body='updated') THEN RAISE EXCEPTION 'notice not restored'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.community_dashboard_layouts WHERE cards->7 = '{"id":"notice","visible":false}'::jsonb) THEN RAISE EXCEPTION 'layout not preserved'; END IF;
END $$;
SELECT public.set_community_notice('00000000-0000-0000-0000-000000000001','');
COMMIT;
\ir ../supabase/add_community_notices.sql
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.community_notices WHERE body='') THEN RAISE EXCEPTION 'empty notice not preserved'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.community_dashboard_layouts WHERE cards->7 = '{"id":"notice","visible":false}'::jsonb) THEN RAISE EXCEPTION 'rerun changed order'; END IF;
END $$;
\echo 'Community notice migration and authorization checks passed.'
