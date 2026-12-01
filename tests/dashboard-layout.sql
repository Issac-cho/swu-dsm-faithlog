\set ON_ERROR_STOP on
\ir ../supabase/add_dashboard_layout.sql
BEGIN;
INSERT INTO public.profiles(id,name) VALUES
 ('00000000-0000-0000-0000-000000000021','admin'),('00000000-0000-0000-0000-000000000022','member'),
 ('00000000-0000-0000-0000-000000000023','outsider'),('00000000-0000-0000-0000-000000000024','sub admin');
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','admin'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000022','member'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000024','sub_admin');
SELECT set_config('test.cards','[{"id":"commitment","visible":true},{"id":"today","visible":false},{"id":"weekly","visible":true},{"id":"ranking","visible":true},{"id":"cell","visible":false},{"id":"shepherd","visible":false},{"id":"directory","visible":false}]',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000021',true);
SELECT public.set_community_dashboard_layout('00000000-0000-0000-0000-000000000001',current_setting('test.cards')::jsonb);
DO $$ BEGIN
  IF (SELECT cards FROM public.community_dashboard_layouts WHERE community_id='00000000-0000-0000-0000-000000000001') <> current_setting('test.cards')::jsonb
    THEN RAISE EXCEPTION 'saved order or visibility lost'; END IF;
  BEGIN PERFORM public.set_community_dashboard_layout('00000000-0000-0000-0000-000000000001','[{"id":"unknown","visible":true}]');
    RAISE EXCEPTION 'malformed configuration accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='malformed configuration accepted' THEN RAISE; END IF; END;
  BEGIN UPDATE public.community_dashboard_layouts SET cards=current_setting('test.cards')::jsonb;
    RAISE EXCEPTION 'direct write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001','{}');
DO $$ BEGIN
  IF (SELECT cards FROM public.community_dashboard_layouts WHERE community_id='00000000-0000-0000-0000-000000000001') <> current_setting('test.cards')::jsonb
    THEN RAISE EXCEPTION 'disabling modules erased layout'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000022',true);
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.community_dashboard_layouts) THEN RAISE EXCEPTION 'member cannot read layout'; END IF;
  BEGIN PERFORM public.set_community_dashboard_layout('00000000-0000-0000-0000-000000000001',current_setting('test.cards')::jsonb);
    RAISE EXCEPTION 'member edited layout'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='member edited layout' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000024',true);
SELECT public.set_community_dashboard_layout('00000000-0000-0000-0000-000000000001',current_setting('test.cards')::jsonb);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000023',true);
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.community_dashboard_layouts) THEN RAISE EXCEPTION 'outsider read layout'; END IF;
  BEGIN PERFORM public.set_community_dashboard_layout('00000000-0000-0000-0000-000000000001',current_setting('test.cards')::jsonb);
    RAISE EXCEPTION 'outsider edited layout'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='outsider edited layout' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ DECLARE invalid jsonb; BEGIN
  FOREACH invalid IN ARRAY ARRAY['null'::jsonb,'{}','[]','[null]','["today"]',
    replace(current_setting('test.cards'),'"visible":true','"visible":null')::jsonb,
    replace(current_setting('test.cards'),'"today"','"commitment"')::jsonb] LOOP
    IF public.valid_dashboard_cards(invalid) THEN RAISE EXCEPTION 'invalid layout passed validation: %',invalid; END IF;
  END LOOP;
END $$;
ROLLBACK;
\ir ../supabase/add_dashboard_layout.sql
\echo 'Dashboard layout SQL checks passed (validation, admin/sub-admin authorization, member reads, isolation, module preservation, rerun).'
