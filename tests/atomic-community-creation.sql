\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id) VALUES ('a0000000-0000-4000-8000-000000000001'), ('a0000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles(id,name) VALUES ('a0000000-0000-4000-8000-000000000001','creator'), ('a0000000-0000-4000-8000-000000000002','other');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
SELECT public.create_community_with_admin('b0000000-0000-4000-8000-000000000001','created');
SELECT public.create_community_with_admin('b0000000-0000-4000-8000-000000000001','retry');
DO $$ BEGIN
 IF (SELECT count(*) FROM public.community_memberships WHERE community_id='b0000000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'duplicate membership'; END IF;
 IF (SELECT name FROM public.communities WHERE id='b0000000-0000-4000-8000-000000000001')<>'created' THEN RAISE EXCEPTION 'retry overwrote name'; END IF;
 BEGIN
  PERFORM public.create_community_with_admin('b0000000-0000-4000-8000-000000000002','duplicate');
  RAISE EXCEPTION 'test: duplicate creation accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> '이미 소속된 공동체가 있습니다. 현재 소속을 확인해주세요.' THEN RAISE; END IF;
 END;
END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 BEGIN
  PERFORM public.create_community_with_admin('b0000000-0000-4000-8000-000000000001','takeover');
  RAISE EXCEPTION 'test: another user replay accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> '이미 사용 중인 요청입니다. 현재 소속을 확인해주세요.' THEN RAISE; END IF;
 END;
END $$;
RESET ROLE;
-- Force the second write to fail and verify the first write is rolled back too.
DELETE FROM public.profiles WHERE id='a0000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.create_community_with_admin('b0000000-0000-4000-8000-000000000003','must rollback');
  RAISE EXCEPTION 'test: missing profile accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.communities WHERE id='b0000000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION 'partial community remains'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN
 BEGIN
  PERFORM public.create_community_with_admin('b0000000-0000-4000-8000-000000000004','unauthenticated');
  RAISE EXCEPTION 'test: unauthenticated creation accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> '로그인이 필요합니다.' THEN RAISE; END IF;
 END;
END $$;
ROLLBACK;
