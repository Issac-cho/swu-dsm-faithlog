-- Apply after add_community_notices.sql and existing closure/maintenance migrations.
BEGIN;
ALTER TABLE public.community_modules DROP CONSTRAINT IF EXISTS community_modules_enabled_modules_check;
ALTER TABLE public.community_modules ADD CONSTRAINT community_modules_enabled_modules_check
 CHECK (enabled_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer','notifications','notice','intercession']::text[]);
CREATE OR REPLACE FUNCTION public.set_community_modules(p_community_id uuid, p_modules text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text[];
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF p_modules IS NULL OR array_position(p_modules,NULL) IS NOT NULL
    OR NOT (p_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer','notifications','notice','intercession']::text[])
    OR cardinality(p_modules) <> (SELECT count(DISTINCT x) FROM unnest(p_modules) x)
    OR (('talent' = ANY(p_modules) OR 'prayer' = ANY(p_modules)) AND NOT ('checklist' = ANY(p_modules))) THEN
    RAISE EXCEPTION '유효하지 않은 기능 조합입니다.';
  END IF;
  -- Same community lock as checklist writes, reward claims, and membership initialization.
  PERFORM 1 FROM public.communities WHERE id = p_community_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '공동체를 찾을 수 없습니다.'; END IF;
  SELECT enabled_modules INTO previous FROM public.community_modules WHERE community_id = p_community_id;
  previous := COALESCE(previous,'{}');
  INSERT INTO public.community_modules(community_id,enabled_modules,talent_enabled_at)
  VALUES (p_community_id,p_modules,CASE WHEN 'talent' = ANY(p_modules) THEN now() END)
  ON CONFLICT (community_id) DO UPDATE SET enabled_modules = EXCLUDED.enabled_modules,
    talent_enabled_at = CASE WHEN 'talent' = ANY(p_modules) AND NOT ('talent' = ANY(previous))
      THEN now() ELSE public.community_modules.talent_enabled_at END, updated_at = now();
  IF 'checklist' = ANY(p_modules) AND NOT ('checklist' = ANY(previous)) THEN
    PERFORM public.seed_module_checklist(p_community_id);
  END IF;
  IF 'talent' = ANY(p_modules) AND NOT ('talent' = ANY(previous)) THEN
    PERFORM public.seed_module_talent(p_community_id);
  END IF;
END;
$$;


CREATE TABLE IF NOT EXISTS public.intercession_requests (
  id uuid PRIMARY KEY,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) <= 2000 AND body ~ '[^[:space:]]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intercession_requests_community_order ON public.intercession_requests(community_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS intercession_requests_user ON public.intercession_requests(user_id);
CREATE TABLE IF NOT EXISTS public.intercession_participants (
  request_id uuid NOT NULL REFERENCES public.intercession_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (request_id, user_id)
);
CREATE INDEX IF NOT EXISTS intercession_participants_user ON public.intercession_participants(user_id);
ALTER TABLE public.intercession_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intercession_participants ENABLE ROW LEVEL SECURITY;
-- Only the scoped RPCs expose data. Participant identities are never returned.
REVOKE ALL ON public.intercession_requests, public.intercession_participants FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_intercession(p_community uuid, p_offset integer DEFAULT 0)
RETURNS TABLE(id uuid, author_name text, body text, created_at timestamptz, own boolean, participated boolean, participant_count bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF NOT public.module_community_member(p_community) OR NOT public.community_module_enabled(p_community,'intercession') THEN
    RAISE EXCEPTION '공동체 접근 권한이 없습니다.';
  END IF;
  RETURN QUERY SELECT r.id, COALESCE(NULLIF(btrim(p.name),''),'이름 미등록'), r.body, r.created_at, r.user_id = actor,
    EXISTS (SELECT 1 FROM public.intercession_participants a WHERE a.request_id = r.id AND a.user_id = actor),
    (SELECT count(*) FROM public.intercession_participants a WHERE a.request_id = r.id)
  FROM public.intercession_requests r JOIN public.profiles p ON p.id = r.user_id
  WHERE r.community_id = p_community
  ORDER BY r.created_at DESC, r.id DESC OFFSET greatest(p_offset,0) LIMIT 21;
END;
$$;

CREATE OR REPLACE FUNCTION public.mutate_intercession(p_community uuid, p_id uuid, p_operation text, p_body text DEFAULT NULL, p_participated boolean DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); request_owner uuid;
BEGIN
  -- Use the same lock as module setting changes, serializing writes within a community.
  PERFORM 1 FROM public.communities WHERE id = p_community FOR UPDATE;
  IF NOT FOUND OR NOT public.module_community_member(p_community) THEN RAISE EXCEPTION '공동체 접근 권한이 없습니다.'; END IF;
  IF NOT public.community_module_enabled(p_community,'intercession') THEN RAISE EXCEPTION '공동체에서 이 기능의 사용을 중지했습니다.'; END IF;
  IF NOT public.closure_writable(p_community) THEN RAISE EXCEPTION '공동체 폐쇄 절차가 진행 중이므로 변경할 수 없습니다.'; END IF;
  IF p_id IS NULL OR p_operation IS NULL OR p_operation NOT IN ('create','edit','delete','participate') THEN RAISE EXCEPTION '기도제목을 확인해주세요.'; END IF;
  IF p_operation IN ('create','edit') AND (p_body IS NULL OR char_length(p_body) > 2000 OR p_body !~ '[^[:space:]]') THEN
    RAISE EXCEPTION '기도제목을 확인해주세요.';
  END IF;
  IF p_operation IN ('create','participate') AND NOT EXISTS (
    SELECT 1 FROM public.community_memberships WHERE community_id = p_community AND user_id = actor
  ) THEN RAISE EXCEPTION '공동체 접근 권한이 없습니다.'; END IF;
  IF p_operation = 'create' THEN
    INSERT INTO public.intercession_requests(id, community_id, user_id, body) VALUES (p_id, p_community, actor, p_body)
    ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.intercession_requests r WHERE r.id = p_id AND r.community_id = p_community AND r.user_id = actor AND r.body = p_body) THEN
      RAISE EXCEPTION '이미 사용 중인 요청입니다.';
    END IF;
    RETURN;
  END IF;
  SELECT r.user_id INTO request_owner FROM public.intercession_requests r WHERE r.id = p_id AND r.community_id = p_community FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '기도제목을 찾을 수 없습니다.'; END IF;
  IF p_operation = 'edit' THEN
    IF request_owner <> actor THEN RAISE EXCEPTION '변경 권한이 없습니다.'; END IF;
    UPDATE public.intercession_requests SET body = p_body, updated_at = now() WHERE id = p_id;
  ELSIF p_operation = 'delete' THEN
    IF request_owner <> actor AND NOT public.module_community_admin(p_community) THEN RAISE EXCEPTION '변경 권한이 없습니다.'; END IF;
    DELETE FROM public.intercession_requests WHERE id = p_id;
  ELSE
    IF request_owner = actor OR p_participated IS NULL THEN RAISE EXCEPTION '변경 권한이 없습니다.'; END IF;
    IF p_participated THEN
      INSERT INTO public.intercession_participants(request_id, user_id) VALUES (p_id, actor) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM public.intercession_participants WHERE request_id = p_id AND user_id = actor;
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.list_intercession(uuid,integer), public.mutate_intercession(uuid,uuid,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_intercession(uuid,integer), public.mutate_intercession(uuid,uuid,text,text,boolean) TO authenticated;

SELECT public.install_community_closure_guards();
SELECT public.install_maintenance_guards();
COMMIT;
