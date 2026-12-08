BEGIN;

-- Community and administrator membership must commit together. A stable client UUID
-- makes a lost response retry safe; the account lock serializes concurrent creation.
CREATE OR REPLACE FUNCTION public.create_community_with_admin(p_id uuid, p_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
  IF p_id IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION '공동체 이름과 요청을 확인해주세요.';
  END IF;
  PERFORM 1 FROM auth.users WHERE id = actor FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.communities WHERE id = p_id) THEN
    IF EXISTS (SELECT 1 FROM public.community_memberships WHERE community_id = p_id AND user_id = actor AND role = 'admin') THEN
      RETURN p_id;
    END IF;
    RAISE EXCEPTION '이미 사용 중인 요청입니다. 현재 소속을 확인해주세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.community_memberships WHERE user_id = actor) THEN
    RAISE EXCEPTION '이미 소속된 공동체가 있습니다. 현재 소속을 확인해주세요.';
  END IF;
  INSERT INTO public.communities(id, name) VALUES (p_id, btrim(p_name));
  INSERT INTO public.community_memberships(community_id, user_id, role) VALUES (p_id, actor, 'admin');
  RETURN p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_community_with_admin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_community_with_admin(uuid, text) TO authenticated;

COMMIT;
