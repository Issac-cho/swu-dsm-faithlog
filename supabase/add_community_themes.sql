BEGIN;

CREATE TABLE IF NOT EXISTS public.community_themes (
  community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
  theme text NOT NULL DEFAULT 'pink' CHECK (theme IN ('pink', 'blue', 'green', 'purple', 'orange')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.community_themes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.community_themes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.community_themes TO authenticated;

DROP POLICY IF EXISTS "Members read community theme" ON public.community_themes;
CREATE POLICY "Members read community theme" ON public.community_themes
FOR SELECT TO authenticated USING (
  public.is_operator((SELECT auth.uid())) OR EXISTS (
    SELECT 1 FROM public.community_memberships m
    WHERE m.community_id = community_themes.community_id AND m.user_id = (SELECT auth.uid())
  )
);

CREATE OR REPLACE FUNCTION public.set_community_theme(p_community_id uuid, p_theme text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
    public.is_operator(auth.uid()) OR EXISTS (
      SELECT 1 FROM public.community_memberships m
      WHERE m.community_id = p_community_id AND m.user_id = auth.uid() AND m.role IN ('admin', 'sub_admin')
    )
  ) THEN
    RAISE EXCEPTION '관리자 권한이 없습니다.';
  END IF;
  IF p_theme IS NULL OR p_theme NOT IN ('pink', 'blue', 'green', 'purple', 'orange') THEN
    RAISE EXCEPTION '올바른 테마를 선택해주세요.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.communities WHERE id = p_community_id) THEN
    RAISE EXCEPTION '공동체를 찾을 수 없습니다.';
  END IF;
  INSERT INTO public.community_themes(community_id, theme) VALUES(p_community_id, p_theme)
  ON CONFLICT(community_id) DO UPDATE SET theme = EXCLUDED.theme, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.set_community_theme(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_community_theme(uuid,text) TO authenticated;

COMMIT;
