\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION public.test_assert(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %',message; END IF; END $$;
SELECT public.test_assert((SELECT cardinality(enabled_modules)=6 FROM public.community_modules WHERE community_id='00000000-0000-0000-0000-000000000001'),'existing community keeps all modules');
INSERT INTO public.profiles(id,name) VALUES
 ('00000000-0000-0000-0000-000000000011','admin'),('00000000-0000-0000-0000-000000000012','member'),
 ('00000000-0000-0000-0000-000000000013','related'),('00000000-0000-0000-0000-000000000014','outsider');
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','admin'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','member'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013','member');
INSERT INTO public.communities(id,name) VALUES ('00000000-0000-0000-0000-000000000002','blank');
INSERT INTO public.community_memberships(community_id,user_id,role) VALUES
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000014','admin');
SELECT public.test_assert((SELECT cardinality(enabled_modules)=0 FROM public.community_modules WHERE community_id='00000000-0000-0000-0000-000000000002'),'new community is blank');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM public.checklist_items WHERE community_id='00000000-0000-0000-0000-000000000002'),'no checklist seeded for blank community');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM public.talent_policies WHERE community_id='00000000-0000-0000-0000-000000000002'),'no talent policies seeded for blank community');
INSERT INTO public.cells(id,community_id,name) VALUES ('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000001','cell');
UPDATE public.community_memberships SET cell_id='00000000-0000-0000-0000-000000000100'
WHERE user_id IN ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000013');
INSERT INTO public.shepherd_relationships(community_id,shepherd_id,sheep_id) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000013');
INSERT INTO public.weekly_reflections(community_id,user_id,week_start_date,commitment) VALUES
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012',current_date,'keep me');
INSERT INTO public.checklist_records(user_id,checklist_item_id,record_date,completed,memo)
SELECT user_id,id,(now() AT TIME ZONE 'Asia/Seoul')::date,true,'keep memo' FROM public.checklist_items
WHERE user_id='00000000-0000-0000-0000-000000000012' AND name='기도';
INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES
 ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',10,'existing');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
DO $$ BEGIN
  BEGIN PERFORM public.set_community_modules('00000000-0000-0000-0000-000000000001','{}');
    RAISE EXCEPTION 'member changed modules'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='member changed modules' THEN RAISE; END IF; END;
  BEGIN UPDATE public.community_modules SET enabled_modules='{}';
    RAISE EXCEPTION 'direct settings write succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.seed_module_talent('00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'seed RPC exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Exercise every combination as an authenticated role with deliberately permissive legacy RLS.
DO $$ DECLARE mask integer; chosen text[]; names text[]:=ARRAY['checklist','reflection','talent','cell','shepherd','directory']; i integer;
BEGIN
  FOR mask IN 0..63 LOOP
    chosen:='{}';
    FOR i IN 1..6 LOOP IF (mask & (1 << (i-1)))<>0 THEN chosen:=array_append(chosen,names[i]); END IF; END LOOP;
    PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
    IF 'talent'=ANY(chosen) AND NOT ('checklist'=ANY(chosen)) THEN
      BEGIN PERFORM public.set_community_modules('00000000-0000-0000-0000-000000000001',chosen);
        RAISE EXCEPTION 'invalid dependency accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='invalid dependency accepted' THEN RAISE; END IF; END;
      CONTINUE;
    END IF;
    PERFORM public.set_community_modules('00000000-0000-0000-0000-000000000001',chosen);
    PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
    PERFORM public.test_assert((EXISTS(SELECT 1 FROM public.checklist_records))=('checklist'=ANY(chosen)),'record gate '||mask);
    PERFORM public.test_assert((EXISTS(SELECT 1 FROM public.weekly_reflections))=('reflection'=ANY(chosen)),'reflection gate '||mask);
    PERFORM public.test_assert(public.in_same_cell('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000013')=('cell'=ANY(chosen)),'legacy cell RPC gate '||mask);
    PERFORM public.test_assert(public.is_shepherd_or_sheep('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000013')=('shepherd'=ANY(chosen)),'legacy shepherd RPC gate '||mask);
    PERFORM public.test_assert((EXISTS(SELECT 1 FROM public.cells))=('cell'=ANY(chosen)),'cell gate '||mask);
    PERFORM public.test_assert((EXISTS(SELECT 1 FROM public.shepherd_relationships))=('shepherd'=ANY(chosen)),'shepherd gate '||mask);
    PERFORM public.test_assert((EXISTS(SELECT 1 FROM public.talent_transactions))=('talent'=ANY(chosen)),'talent gate '||mask);
    PERFORM public.test_assert(public.can_read_member_history('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013')
      =('checklist'=ANY(chosen) AND ('cell'=ANY(chosen) OR 'shepherd'=ANY(chosen))),'related history gate '||mask);
    PERFORM public.test_assert((EXISTS(SELECT 1 FROM public.community_memberships WHERE user_id='00000000-0000-0000-0000-000000000013'))
      =('directory'=ANY(chosen) OR 'cell'=ANY(chosen) OR 'shepherd'=ANY(chosen)),'directory gate '||mask);
    IF NOT ('cell'=ANY(chosen) AND 'talent'=ANY(chosen)) THEN
      BEGIN PERFORM public.get_cell_talent_totals('00000000-0000-0000-0000-000000000001');
        RAISE EXCEPTION 'disabled ranking exposed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='disabled ranking exposed' THEN RAISE; END IF; END;
    END IF;
  END LOOP;
END $$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001',ARRAY['checklist']);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
SELECT public.toggle_checklist_record((SELECT id FROM public.checklist_items WHERE name='기도' AND user_id=auth.uid()),(now() AT TIME ZONE 'Asia/Seoul')::date,false);
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=1 AND sum(amount)=10 FROM public.talent_transactions),'disabled talent does not award or remove credits');
SELECT public.test_assert((SELECT count(*)=12 FROM public.checklist_items),'reenabling never duplicates items');
SELECT public.test_assert((SELECT count(*)=5 FROM public.talent_policies),'reenabling never duplicates policies');
SELECT public.test_assert((SELECT commitment='keep me' AND deleted_at IS NULL FROM public.weekly_reflections),'reflections retained');
SELECT public.test_assert((SELECT memo='keep memo' AND deleted_at IS NULL FROM public.checklist_records),'record memo retained');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000001','{}');
DO $$ BEGIN
  BEGIN PERFORM public.reset_community_talents('00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'disabled reset succeeded'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='disabled reset succeeded' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('test.item_id',(SELECT id::text FROM public.checklist_items WHERE user_id='00000000-0000-0000-0000-000000000012' AND name='기도'),true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
DO $$ BEGIN
  BEGIN PERFORM public.toggle_checklist_record(current_setting('test.item_id')::uuid,(now() AT TIME ZONE 'Asia/Seoul')::date,true);
    RAISE EXCEPTION 'disabled toggle succeeded'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='disabled toggle succeeded' THEN RAISE; END IF; END;
  BEGIN PERFORM public.claim_perfect_week_bonus((now() AT TIME ZONE 'Asia/Seoul')::date - extract(dow FROM now() AT TIME ZONE 'Asia/Seoul')::integer);
    RAISE EXCEPTION 'disabled claim succeeded'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='disabled claim succeeded' THEN RAISE; END IF; END;
  BEGIN INSERT INTO public.weekly_reflections(community_id,user_id,week_start_date,commitment)
    VALUES ('00000000-0000-0000-0000-000000000001',auth.uid(),current_date-7,'blocked');
    RAISE EXCEPTION 'disabled direct write succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000014',true);
SELECT public.test_assert(NOT public.can_read_member_history('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012'),'outsider denied');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM public.community_modules WHERE community_id='00000000-0000-0000-0000-000000000001'),'outsider cannot read settings');
-- First activation initializes existing members of a blank community.
SELECT public.set_community_modules('00000000-0000-0000-0000-000000000002',ARRAY['checklist','talent']);
SELECT public.test_assert((SELECT count(*)=4 FROM public.checklist_items WHERE community_id='00000000-0000-0000-0000-000000000002'),'first activation initializes member');
SELECT public.test_assert((SELECT count(*)=5 FROM public.talent_policies WHERE community_id='00000000-0000-0000-0000-000000000002'),'first activation initializes policies');
RESET ROLE;
-- Removing membership archives disabled module data through the trigger, rather than bypassing RLS in app code.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
DELETE FROM public.community_memberships WHERE user_id='00000000-0000-0000-0000-000000000012';
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM public.weekly_reflections WHERE user_id='00000000-0000-0000-0000-000000000012' AND deleted_at IS NULL),'leave archives disabled reflection');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM public.talent_transactions WHERE user_id='00000000-0000-0000-0000-000000000012' AND deleted_at IS NULL),'leave archives disabled talent');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM public.shepherd_relationships),'leave removes disabled relationship');
ROLLBACK;
\echo 'Community module integration checks passed (64 combinations, RLS, RPCs, preservation, initialization).'

-- A repeated deployment must not enable modules in a community created after the first migration.
INSERT INTO public.communities(id,name) VALUES ('00000000-0000-0000-0000-000000000003','rerun blank');
\ir ../supabase/add_community_modules.sql
DO $$ BEGIN IF (SELECT cardinality(enabled_modules) FROM public.community_modules WHERE community_id='00000000-0000-0000-0000-000000000003')<>0
THEN RAISE EXCEPTION 'migration rerun enabled a blank community'; END IF; END $$;
DELETE FROM public.communities WHERE id='00000000-0000-0000-0000-000000000003';
\echo 'Migration rerun preserved the blank community.'
