-- Apply after add_community_modules.sql. Only adds dashboard settings; no existing module behavior changes.
BEGIN;

CREATE OR REPLACE FUNCTION public.valid_dashboard_cards(p_cards jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE card jsonb; ids text[] := '{}';
BEGIN
  IF p_cards IS NULL OR jsonb_typeof(p_cards) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p_cards) <> 7 THEN RETURN false; END IF;
  FOR card IN SELECT value FROM jsonb_array_elements(p_cards) LOOP
    IF jsonb_typeof(card) <> 'object' THEN RETURN false; END IF;
    IF NOT (card ? 'id' AND card ? 'visible') OR (SELECT count(*) FROM jsonb_object_keys(card)) <> 2
      OR jsonb_typeof(card->'id') <> 'string' OR jsonb_typeof(card->'visible') <> 'boolean'
      OR NOT (card->>'id' = ANY(ARRAY['today','weekly','commitment','ranking','cell','shepherd','directory']))
      OR card->>'id' = ANY(ids) THEN RETURN false; END IF;
    ids := array_append(ids,card->>'id');
  END LOOP;
  RETURN true;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_dashboard_layouts (
  community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
  cards jsonb NOT NULL CHECK (public.valid_dashboard_cards(cards)),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.community_dashboard_layouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members read dashboard layout" ON public.community_dashboard_layouts;
CREATE POLICY "Members read dashboard layout" ON public.community_dashboard_layouts
FOR SELECT TO authenticated USING (public.module_community_member(community_id));
REVOKE ALL ON public.community_dashboard_layouts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.community_dashboard_layouts TO authenticated;

CREATE OR REPLACE FUNCTION public.set_community_dashboard_layout(p_community_id uuid,p_cards jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF NOT public.valid_dashboard_cards(p_cards) THEN RAISE EXCEPTION '올바른 대시보드 구성을 선택해주세요.'; END IF;
  -- Store all cards, including ones whose modules are disabled, to preserve the administrator's choices.
  INSERT INTO public.community_dashboard_layouts(community_id,cards) VALUES(p_community_id,p_cards)
  ON CONFLICT(community_id) DO UPDATE SET cards=EXCLUDED.cards,updated_at=now();
END;
$$;
REVOKE ALL ON FUNCTION public.set_community_dashboard_layout(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_community_dashboard_layout(uuid,jsonb) TO authenticated;

COMMIT;
