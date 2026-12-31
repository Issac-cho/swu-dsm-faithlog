-- Apply after existing notification, dashboard and closure migrations.
BEGIN;
ALTER TABLE public.community_modules DROP CONSTRAINT IF EXISTS community_modules_enabled_modules_check;
ALTER TABLE public.community_modules ADD CONSTRAINT community_modules_enabled_modules_check
 CHECK (enabled_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer','notifications','notice']::text[]);
CREATE OR REPLACE FUNCTION public.set_community_modules(p_community_id uuid, p_modules text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text[];
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF p_modules IS NULL OR array_position(p_modules,NULL) IS NOT NULL
    OR NOT (p_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer','notifications','notice']::text[])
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

CREATE OR REPLACE FUNCTION public.valid_dashboard_cards(p_cards jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE card jsonb; ids text[] := '{}';
BEGIN
  IF p_cards IS NULL OR jsonb_typeof(p_cards) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p_cards) <> 8 THEN RETURN false; END IF;
  FOR card IN SELECT value FROM jsonb_array_elements(p_cards) LOOP
    IF jsonb_typeof(card) <> 'object' THEN RETURN false; END IF;
    IF NOT (card ? 'id' AND card ? 'visible') OR (SELECT count(*) FROM jsonb_object_keys(card)) <> 2
      OR jsonb_typeof(card->'id') <> 'string' OR jsonb_typeof(card->'visible') <> 'boolean'
      OR NOT (card->>'id' = ANY(ARRAY['today','weekly','commitment','ranking','cell','shepherd','directory','notice']))
      OR card->>'id' = ANY(ids) THEN RETURN false; END IF;
    ids := array_append(ids,card->>'id');
  END LOOP;
  RETURN true;
END;
$$;

UPDATE public.community_dashboard_layouts
SET cards = '[{"id":"notice","visible":true}]'::jsonb || cards
WHERE NOT cards @> '[{"id":"notice"}]'::jsonb;

CREATE TABLE IF NOT EXISTS public.community_notices (
  community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) <= 300),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.community_notices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS community_notice_read ON public.community_notices;
CREATE POLICY community_notice_read ON public.community_notices FOR SELECT TO authenticated
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id, 'notice'));
REVOKE ALL ON public.community_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.community_notices TO authenticated;

CREATE OR REPLACE FUNCTION public.set_community_notice(p_community_id uuid, p_body text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF p_body IS NULL OR char_length(p_body) > 300 THEN RAISE EXCEPTION '공지 내용을 확인해주세요.'; END IF;
  PERFORM 1 FROM public.communities WHERE id = p_community_id FOR UPDATE;
  IF NOT public.community_module_enabled(p_community_id, 'notice') THEN RAISE EXCEPTION '공동체에서 이 기능의 사용을 중지했습니다.'; END IF;
  INSERT INTO public.community_notices(community_id, body) VALUES (p_community_id, p_body)
  ON CONFLICT (community_id) DO UPDATE SET body = EXCLUDED.body, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.set_community_notice(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_community_notice(uuid,text) TO authenticated;

DO $$ BEGIN
  IF to_regprocedure('public.install_community_closure_guards()') IS NOT NULL THEN
    PERFORM public.install_community_closure_guards();
  END IF;
  IF to_regprocedure('public.install_maintenance_guards()') IS NOT NULL THEN
    PERFORM public.install_maintenance_guards();
  END IF;
END $$;
COMMIT;
