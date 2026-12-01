-- Apply after the existing schema and fix_perfect_week_bonus_claim.sql.
-- Existing communities keep all features; new communities start empty.
BEGIN;

CREATE TABLE IF NOT EXISTS public.community_modules (
  community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
  enabled_modules text[] NOT NULL DEFAULT '{}',
  talent_enabled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (enabled_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory']::text[]),
  CHECK (NOT ('talent' = ANY(enabled_modules)) OR 'checklist' = ANY(enabled_modules))
);
ALTER TABLE public.community_modules ENABLE ROW LEVEL SECURITY;
INSERT INTO public.community_modules(community_id, enabled_modules)
SELECT id, ARRAY['checklist','reflection','talent','cell','shepherd','directory'] FROM public.communities
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.community_module_enabled(p_community_id uuid, p_module text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.community_modules m WHERE m.community_id = p_community_id
    AND p_module = ANY(m.enabled_modules)
    AND (p_module <> 'talent' OR 'checklist' = ANY(m.enabled_modules)));
$$;

CREATE OR REPLACE FUNCTION public.module_community_member(p_community_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_operator(auth.uid()) OR EXISTS (
    SELECT 1 FROM public.community_memberships WHERE community_id = p_community_id AND user_id = auth.uid()));
$$;

CREATE OR REPLACE FUNCTION public.module_community_admin(p_community_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_operator(auth.uid()) OR EXISTS (
    SELECT 1 FROM public.community_memberships WHERE community_id = p_community_id
      AND user_id = auth.uid() AND role IN ('admin','sub_admin')));
$$;

DROP POLICY IF EXISTS "Members read module settings" ON public.community_modules;
CREATE POLICY "Members read module settings" ON public.community_modules FOR SELECT TO authenticated
USING (public.module_community_member(community_id));
REVOKE ALL ON public.community_modules FROM anon, authenticated;
GRANT SELECT ON public.community_modules TO authenticated;

CREATE OR REPLACE FUNCTION public.initialize_community_modules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.community_modules(community_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS initialize_community_modules ON public.communities;
CREATE TRIGGER initialize_community_modules AFTER INSERT ON public.communities
FOR EACH ROW EXECUTE FUNCTION public.initialize_community_modules();

-- Seed only missing defaults. Toggling never deletes or rewrites existing records/settings.
CREATE OR REPLACE FUNCTION public.seed_module_checklist(p_community_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.checklist_items(user_id, community_id, name, type, sort_order)
  SELECT m.user_id, m.community_id, d.name, 'SYSTEM', d.position
  FROM public.community_memberships m
  CROSS JOIN (VALUES ('통독',1),('기도',2),('큐티',3),('적용',4)) AS d(name,position)
  WHERE m.community_id = p_community_id AND NOT EXISTS (
    SELECT 1 FROM public.checklist_items i WHERE i.community_id = m.community_id
      AND i.user_id = m.user_id AND i.type = 'SYSTEM' AND i.name = d.name);
$$;

CREATE OR REPLACE FUNCTION public.seed_module_talent(p_community_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.talent_policies(community_id, checklist_name, talent_amount, is_bonus)
  SELECT p_community_id, d.name, d.amount, false
  FROM (VALUES ('통독',10),('기도',10),('큐티',10),('적용',10),('PERFECT_WEEK_BONUS',50)) AS d(name,amount)
  WHERE NOT EXISTS (SELECT 1 FROM public.talent_policies p WHERE p.community_id = p_community_id
    AND p.checklist_name = d.name AND COALESCE(p.is_bonus,false) = false);
$$;

CREATE OR REPLACE FUNCTION public.set_community_modules(p_community_id uuid, p_modules text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text[];
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF p_modules IS NULL OR array_position(p_modules,NULL) IS NOT NULL
    OR NOT (p_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory']::text[])
    OR cardinality(p_modules) <> (SELECT count(DISTINCT x) FROM unnest(p_modules) x)
    OR ('talent' = ANY(p_modules) AND NOT ('checklist' = ANY(p_modules))) THEN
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

CREATE OR REPLACE FUNCTION public.handle_new_community_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.communities WHERE id = NEW.community_id FOR SHARE;
  IF public.community_module_enabled(NEW.community_id,'checklist') THEN
    PERFORM public.seed_module_checklist(NEW.community_id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.handle_new_community_policies()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.community_module_enabled(NEW.id,'talent') THEN PERFORM public.seed_module_talent(NEW.id); END IF;
  RETURN NEW;
END;
$$;

-- Older installations do not have a community_id on shepherd relationships.
ALTER TABLE public.shepherd_relationships ADD COLUMN IF NOT EXISTS community_id uuid REFERENCES public.communities(id) ON DELETE CASCADE;
UPDATE public.shepherd_relationships r SET community_id = (
  SELECT a.community_id FROM public.community_memberships a JOIN public.community_memberships b USING (community_id)
  WHERE a.user_id = r.shepherd_id AND b.user_id = r.sheep_id ORDER BY a.created_at DESC LIMIT 1
) WHERE r.community_id IS NULL;
-- Legacy orphan relationships are preserved but unavailable until a valid community is assigned.
CREATE INDEX IF NOT EXISTS shepherd_relationships_community ON public.shepherd_relationships(community_id);

CREATE OR REPLACE FUNCTION public.can_read_member_history(p_community_id uuid, p_target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.community_module_enabled(p_community_id,'checklist')
    AND EXISTS (SELECT 1 FROM public.community_memberships WHERE community_id = p_community_id AND user_id = p_target)
    AND (public.is_operator(auth.uid()) OR EXISTS (
      SELECT 1 FROM public.community_memberships viewer
      JOIN public.community_memberships target ON target.community_id = viewer.community_id
      WHERE viewer.community_id = p_community_id AND viewer.user_id = auth.uid() AND target.user_id = p_target
        AND (viewer.user_id = target.user_id OR viewer.role IN ('admin','sub_admin')
          OR (public.community_module_enabled(p_community_id,'cell') AND viewer.cell_id IS NOT NULL AND viewer.cell_id = target.cell_id)
          OR (public.community_module_enabled(p_community_id,'shepherd') AND EXISTS (
            SELECT 1 FROM public.shepherd_relationships r WHERE r.community_id = p_community_id
              AND ((r.shepherd_id = viewer.user_id AND r.sheep_id = target.user_id)
                OR (r.sheep_id = viewer.user_id AND r.shepherd_id = target.user_id)))))));
$$;


-- Legacy RLS helpers are also callable as RPCs: never report a disabled relationship.
CREATE OR REPLACE FUNCTION public.in_same_cell(user_a uuid,user_b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IN (user_a,user_b) AND EXISTS (
    SELECT 1 FROM public.community_memberships a JOIN public.community_memberships b
      ON a.community_id = b.community_id AND a.cell_id = b.cell_id
    WHERE a.user_id = user_a AND b.user_id = user_b AND a.cell_id IS NOT NULL
      AND public.community_module_enabled(a.community_id,'cell'));
$$;
CREATE OR REPLACE FUNCTION public.is_shepherd_or_sheep(user_a uuid,user_b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IN (user_a,user_b) AND EXISTS (
    SELECT 1 FROM public.shepherd_relationships r WHERE public.community_module_enabled(r.community_id,'shepherd')
      AND ((r.shepherd_id = user_a AND r.sheep_id = user_b) OR (r.shepherd_id = user_b AND r.sheep_id = user_a)));
$$;

-- Restrictive policies are ANDed with all existing permissive policies, including operator policies.
DROP POLICY IF EXISTS module_items ON public.checklist_items;
CREATE POLICY module_items ON public.checklist_items AS RESTRICTIVE FOR ALL
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'checklist'))
WITH CHECK (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'checklist') AND user_id = auth.uid());
DROP POLICY IF EXISTS module_item_history ON public.checklist_items;
CREATE POLICY module_item_history ON public.checklist_items AS RESTRICTIVE FOR SELECT
USING (public.can_read_member_history(community_id,user_id));

DROP POLICY IF EXISTS module_records ON public.checklist_records;
CREATE POLICY module_records ON public.checklist_records AS RESTRICTIVE FOR ALL
USING (EXISTS (SELECT 1 FROM public.checklist_items i WHERE i.id = checklist_item_id AND i.user_id = checklist_records.user_id
  AND public.can_read_member_history(i.community_id,checklist_records.user_id)))
WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.checklist_items i WHERE i.id = checklist_item_id
  AND i.user_id = auth.uid() AND public.community_module_enabled(i.community_id,'checklist')));

DROP POLICY IF EXISTS module_reflections ON public.weekly_reflections;
CREATE POLICY module_reflections ON public.weekly_reflections AS RESTRICTIVE FOR ALL
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'reflection'))
WITH CHECK (user_id = auth.uid() AND public.module_community_member(community_id) AND public.community_module_enabled(community_id,'reflection'));

DROP POLICY IF EXISTS module_talent ON public.talent_transactions;
CREATE POLICY module_talent ON public.talent_transactions AS RESTRICTIVE FOR ALL
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'talent')
  AND (user_id = auth.uid() OR public.module_community_admin(community_id) OR EXISTS (
    SELECT 1 FROM public.community_memberships a JOIN public.community_memberships b ON a.community_id = b.community_id AND a.cell_id = b.cell_id
    WHERE a.community_id = talent_transactions.community_id AND a.user_id = auth.uid() AND b.user_id = talent_transactions.user_id
      AND a.cell_id IS NOT NULL AND public.community_module_enabled(a.community_id,'cell'))))
WITH CHECK (public.module_community_admin(community_id) AND public.community_module_enabled(community_id,'talent'));
DROP POLICY IF EXISTS module_talent_policies ON public.talent_policies;
CREATE POLICY module_talent_policies ON public.talent_policies AS RESTRICTIVE FOR ALL
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'talent'))
WITH CHECK (public.module_community_admin(community_id) AND public.community_module_enabled(community_id,'talent'));

DROP POLICY IF EXISTS module_cells ON public.cells;
CREATE POLICY module_cells ON public.cells AS RESTRICTIVE FOR ALL
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'cell'))
WITH CHECK (public.module_community_admin(community_id) AND public.community_module_enabled(community_id,'cell'));
DROP POLICY IF EXISTS module_shepherd ON public.shepherd_relationships;
CREATE POLICY module_shepherd ON public.shepherd_relationships AS RESTRICTIVE FOR ALL
USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'shepherd'))
WITH CHECK (public.module_community_admin(community_id) AND public.community_module_enabled(community_id,'shepherd')
  AND EXISTS (SELECT 1 FROM public.community_memberships WHERE community_id = shepherd_relationships.community_id AND user_id = shepherd_id)
  AND EXISTS (SELECT 1 FROM public.community_memberships WHERE community_id = shepherd_relationships.community_id AND user_id = sheep_id));

-- Enforce cell assignment even when community_memberships is updated directly.
CREATE OR REPLACE FUNCTION public.guard_module_cell_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.cell_id IS NOT NULL)
    OR (TG_OP = 'UPDATE' AND NEW.cell_id IS DISTINCT FROM OLD.cell_id) THEN
    IF NOT public.community_module_enabled(NEW.community_id,'cell') OR (NEW.cell_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.cells WHERE id = NEW.cell_id AND community_id = NEW.community_id
    )) THEN RAISE EXCEPTION '셀 기능을 사용할 수 없거나 다른 공동체의 셀입니다.'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_module_cell_assignment ON public.community_memberships;
CREATE TRIGGER guard_module_cell_assignment BEFORE INSERT OR UPDATE ON public.community_memberships
FOR EACH ROW EXECUTE FUNCTION public.guard_module_cell_assignment();

-- Directory data may also be needed by cells, shepherd relationships, and reflection authors.
CREATE OR REPLACE FUNCTION public.can_read_module_member(p_community_id uuid, p_target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_target = auth.uid() OR public.module_community_admin(p_community_id) OR EXISTS (
    SELECT 1 FROM public.community_memberships v JOIN public.community_memberships t USING (community_id)
    WHERE v.community_id = p_community_id AND v.user_id = auth.uid() AND t.user_id = p_target
      AND (public.community_module_enabled(p_community_id,'directory')
        OR (public.community_module_enabled(p_community_id,'cell') AND v.cell_id IS NOT NULL AND v.cell_id = t.cell_id)
        OR (public.community_module_enabled(p_community_id,'shepherd') AND EXISTS (
          SELECT 1 FROM public.shepherd_relationships r WHERE r.community_id = p_community_id
            AND ((r.shepherd_id = v.user_id AND r.sheep_id = t.user_id) OR (r.sheep_id = v.user_id AND r.shepherd_id = t.user_id))))));
$$;
DROP POLICY IF EXISTS module_member_directory ON public.community_memberships;
CREATE POLICY module_member_directory ON public.community_memberships AS RESTRICTIVE FOR SELECT
USING (public.can_read_module_member(community_id,user_id));

-- Explicit API authorization for SECURITY DEFINER aggregate functions.
CREATE OR REPLACE FUNCTION public.get_cell_talent_totals(p_community_id uuid)
RETURNS TABLE(cell_id uuid,cell_name text,total_talent bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.module_community_member(p_community_id) OR NOT public.community_module_enabled(p_community_id,'cell')
    OR NOT public.community_module_enabled(p_community_id,'talent') THEN RAISE EXCEPTION '기능 접근 권한이 없습니다.'; END IF;
  RETURN QUERY SELECT c.id,c.name,COALESCE(sum(t.amount),0)::bigint FROM public.cells c
    LEFT JOIN public.community_memberships m ON m.cell_id = c.id AND m.community_id = c.community_id
    LEFT JOIN public.talent_transactions t ON t.user_id = m.user_id AND t.community_id = c.community_id AND t.deleted_at IS NULL
    WHERE c.community_id = p_community_id GROUP BY c.id,c.name;
END;
$$;
CREATE OR REPLACE FUNCTION public.get_community_member_talent_totals(p_community_id uuid)
RETURNS TABLE(user_id uuid,total_talent bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.module_community_admin(p_community_id) OR NOT public.community_module_enabled(p_community_id,'talent') THEN
    RAISE EXCEPTION '기능 접근 권한이 없습니다.';
  END IF;
  RETURN QUERY SELECT m.user_id,COALESCE(sum(t.amount),0)::bigint FROM public.community_memberships m
    LEFT JOIN public.talent_transactions t ON t.user_id = m.user_id AND t.community_id = m.community_id AND t.deleted_at IS NULL
    WHERE m.community_id = p_community_id GROUP BY m.user_id;
END;
$$;

-- Only authenticated API callers can use public module helpers; seed functions are trigger/RPC-only.
REVOKE ALL ON FUNCTION public.seed_module_checklist(uuid), public.seed_module_talent(uuid),
  public.initialize_community_modules(), public.guard_module_cell_assignment(),
  public.handle_new_community_member(), public.handle_new_community_policies() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_community_modules(uuid,text[]), public.can_read_member_history(uuid,uuid),
  public.get_cell_talent_totals(uuid), public.get_community_member_talent_totals(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_community_modules(uuid,text[]), public.can_read_member_history(uuid,uuid),
  public.get_cell_talent_totals(uuid), public.get_community_member_talent_totals(uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.can_read_module_profile(p_target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_target = auth.uid() OR public.is_operator(auth.uid()) OR EXISTS (
    SELECT 1 FROM public.community_memberships m WHERE m.user_id = p_target
      AND (public.can_read_module_member(m.community_id,p_target)
        OR (public.module_community_member(m.community_id) AND public.community_module_enabled(m.community_id,'reflection')
          AND EXISTS (SELECT 1 FROM public.weekly_reflections r WHERE r.community_id = m.community_id AND r.user_id = p_target AND r.deleted_at IS NULL))));
$$;
DROP POLICY IF EXISTS module_profile_directory ON public.profiles;
CREATE POLICY module_profile_directory ON public.profiles AS RESTRICTIVE FOR SELECT USING (public.can_read_module_profile(id));



CREATE OR REPLACE FUNCTION public.toggle_checklist_record(
  p_item_id uuid,
  p_date date,
  p_completed boolean
)
RETURNS void AS $$
DECLARE
  v_user_id uuid;
  v_community_id uuid;
  v_item_name text;
  v_item_type text;
  v_record_id uuid;
  v_talent_start_date date;
  v_talent_amount integer;
  v_now timestamp with time zone;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  v_now := now();

  -- Get item info
  SELECT community_id, name, type INTO v_community_id, v_item_name, v_item_type
  FROM public.checklist_items
  WHERE id = p_item_id AND user_id = v_user_id AND deleted_at IS NULL AND is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item not found or access denied';
  END IF;

  SELECT talent_start_date INTO v_talent_start_date
  FROM public.communities WHERE id = v_community_id FOR SHARE;

  IF NOT public.module_community_member(v_community_id) OR NOT public.community_module_enabled(v_community_id,'checklist') THEN
    RAISE EXCEPTION '공동체에서 이 기능의 사용을 중지했습니다.';
  END IF;
  IF p_date IS NULL OR p_date < (now() AT TIME ZONE 'Asia/Seoul')::date - 6
    OR p_date > (now() AT TIME ZONE 'Asia/Seoul')::date THEN RAISE EXCEPTION '수정 가능한 기간이 아닙니다.'; END IF;

  -- Upsert record
  INSERT INTO public.checklist_records (user_id, checklist_item_id, record_date, completed, updated_at)
  VALUES (v_user_id, p_item_id, p_date, p_completed, v_now)
  ON CONFLICT (user_id, checklist_item_id, record_date)
  DO UPDATE SET completed = EXCLUDED.completed, updated_at = EXCLUDED.updated_at
  RETURNING id INTO v_record_id;

  -- Handle talent transaction if SYSTEM item
  IF v_item_type = 'SYSTEM' AND public.community_module_enabled(v_community_id,'talent')
    AND NOT EXISTS (SELECT 1 FROM public.community_modules WHERE community_id = v_community_id
      AND p_date < (talent_enabled_at AT TIME ZONE 'Asia/Seoul')::date) AND (v_talent_start_date IS NULL OR p_date >= v_talent_start_date) THEN
    -- 1. Try to find an active bonus policy for this record's date
    SELECT talent_amount INTO v_talent_amount
    FROM public.talent_policies
    WHERE community_id = v_community_id
      AND checklist_name = v_item_name
      AND is_bonus = true
      AND p_date >= bonus_start_date
      AND p_date <= bonus_end_date
      AND v_now <= claim_deadline
    ORDER BY created_at DESC
    LIMIT 1;

    -- 2. If no valid bonus policy is found, fallback to base policy (safely check NULL)
    IF v_talent_amount IS NULL THEN
      SELECT talent_amount INTO v_talent_amount
      FROM public.talent_policies
      WHERE community_id = v_community_id
        AND checklist_name = v_item_name
        AND (is_bonus = false OR is_bonus IS NULL)
      LIMIT 1;
    END IF;

    IF v_talent_amount IS NULL THEN
      v_talent_amount := 0;
    END IF;

    DECLARE
      v_current_sum integer;
      v_expected_sum integer;
      v_diff integer;
    BEGIN
      -- Get current sum of transactions for this record
      SELECT COALESCE(SUM(amount), 0) INTO v_current_sum
      FROM public.talent_transactions
      WHERE checklist_record_id = v_record_id
        AND deleted_at IS NULL;

      IF p_completed THEN
        v_expected_sum := v_talent_amount;
      ELSE
        v_expected_sum := 0;
      END IF;

      v_diff := v_expected_sum - v_current_sum;

      IF v_diff > 0 THEN
        INSERT INTO public.talent_transactions (user_id, community_id, checklist_record_id, amount, reason)
        VALUES (v_user_id, v_community_id, v_record_id, v_diff, 'CHECKLIST_COMPLETED');
      ELSIF v_diff < 0 THEN
        INSERT INTO public.talent_transactions (user_id, community_id, checklist_record_id, amount, reason)
        VALUES (v_user_id, v_community_id, v_record_id, v_diff, 'CHECKLIST_UNCOMPLETED');
      END IF;
    END;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE FUNCTION public.claim_perfect_week_bonus(p_week_start date)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_community uuid;
  v_start date;
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_current_week date;
  v_total bigint;
  v_completed bigint;
  v_amount integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION '로그인이 필요합니다.';
  END IF;

  v_current_week := v_today - extract(dow FROM v_today)::integer;
  IF p_week_start IS NULL OR extract(dow FROM p_week_start) <> 0
    OR p_week_start > v_current_week OR p_week_start < v_current_week - 14 THEN
    RAISE EXCEPTION '유효한 수령 대상 주간이 아닙니다.';
  END IF;

  -- Serialize claims for this member, including retries from multiple tabs.
  SELECT community_id INTO v_community
  FROM public.community_memberships WHERE user_id = v_user
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '소속 공동체를 찾을 수 없습니다.';
  END IF;

  -- Coordinate with reset_community_talents, which locks the same community.
  SELECT talent_start_date INTO v_start
  FROM public.communities WHERE id = v_community FOR SHARE;
  IF NOT public.community_module_enabled(v_community,'talent') THEN RAISE EXCEPTION '공동체에서 이 기능의 사용을 중지했습니다.'; END IF;
  IF EXISTS (SELECT 1 FROM public.community_modules WHERE community_id = v_community
    AND p_week_start < (talent_enabled_at AT TIME ZONE 'Asia/Seoul')::date) THEN
    RAISE EXCEPTION '달란트 기능 활성화 이전 주간의 보상은 수령할 수 없습니다.';
  END IF;
  IF v_start IS NOT NULL AND p_week_start < v_start THEN
    RAISE EXCEPTION '초기화 이전 주간의 보상은 수령할 수 없습니다.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.talent_transactions
    WHERE user_id = v_user AND community_id = v_community
      AND reason = 'PERFECT_WEEK_BONUS' AND deleted_at IS NULL
      AND metadata @> jsonb_build_object('week_start', p_week_start::text)
  ) THEN
    RETURN;
  END IF;

  -- Match getActiveItemsForDay: Korean creation and archive dates are inclusive.
  WITH required AS (
    SELECT i.id, p_week_start + day AS record_date
    FROM public.checklist_items i CROSS JOIN generate_series(0, 6) day
    WHERE i.user_id = v_user AND i.community_id = v_community AND i.type = 'SYSTEM'
      AND (i.created_at AT TIME ZONE 'Asia/Seoul')::date <= p_week_start + day
      AND (
        COALESCE(i.deleted_at, CASE WHEN NOT i.is_active THEN i.updated_at END) IS NULL
        OR (COALESCE(i.deleted_at, CASE WHEN NOT i.is_active THEN i.updated_at END)
          AT TIME ZONE 'Asia/Seoul')::date >= p_week_start + day
      )
  )
  SELECT count(*), count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM public.checklist_records r
    WHERE r.user_id = v_user AND r.checklist_item_id = required.id
      AND r.record_date = required.record_date AND r.completed AND r.deleted_at IS NULL
  )) INTO v_total, v_completed FROM required;

  IF v_total = 0 OR v_completed <> v_total OR p_week_start + 6 > v_today THEN
    RAISE EXCEPTION '해당 주의 기본 항목을 모두 완료해야 보상을 받을 수 있습니다.';
  END IF;

  SELECT talent_amount INTO v_amount FROM public.talent_policies
  WHERE community_id = v_community AND checklist_name = 'PERFECT_WEEK_BONUS'
    AND COALESCE(is_bonus, false) = false
  ORDER BY created_at DESC LIMIT 1;

  INSERT INTO public.talent_transactions(user_id, community_id, amount, reason, metadata)
  VALUES (v_user, v_community, COALESCE(v_amount, 50), 'PERFECT_WEEK_BONUS',
    jsonb_build_object('week_start', p_week_start::text));
END;
$$;

REVOKE ALL ON FUNCTION public.claim_perfect_week_bonus(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_perfect_week_bonus(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_community_talents(p_community_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
    public.is_operator(auth.uid()) OR EXISTS (
      SELECT 1 FROM public.community_memberships AS m
      WHERE m.community_id = p_community_id
        AND m.user_id = auth.uid()
        AND m.role IN ('admin', 'sub_admin')
    )
  ) THEN
    RAISE EXCEPTION '관리자 권한이 없습니다.';
  END IF;

  PERFORM 1 FROM public.communities WHERE id = p_community_id FOR UPDATE;
  IF NOT public.community_module_enabled(p_community_id,'talent') THEN RAISE EXCEPTION '공동체에서 이 기능의 사용을 중지했습니다.'; END IF;

  UPDATE public.communities
  SET talent_start_date = (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date
  WHERE id = p_community_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION '공동체를 찾을 수 없습니다.';
  END IF;

  DELETE FROM public.talent_transactions WHERE community_id = p_community_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_community_talents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_community_talents(uuid) TO authenticated;

-- Self-service leaving still archives data even if its module is disabled.
-- This is separate from toggling a module, which never archives or deletes data.
CREATE OR REPLACE FUNCTION public.handle_community_leave()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.user_id = auth.uid() THEN
    UPDATE public.checklist_items SET deleted_at = now(), is_active = false
      WHERE community_id = OLD.community_id AND user_id = OLD.user_id AND deleted_at IS NULL;
    UPDATE public.talent_transactions SET deleted_at = now()
      WHERE community_id = OLD.community_id AND user_id = OLD.user_id AND deleted_at IS NULL;
    UPDATE public.weekly_reflections SET deleted_at = now()
      WHERE community_id = OLD.community_id AND user_id = OLD.user_id AND deleted_at IS NULL;
  END IF;
  DELETE FROM public.shepherd_relationships WHERE community_id = OLD.community_id
    AND (shepherd_id = OLD.user_id OR sheep_id = OLD.user_id);
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS on_membership_deleted ON public.community_memberships;
CREATE TRIGGER on_membership_deleted AFTER DELETE ON public.community_memberships
FOR EACH ROW EXECUTE FUNCTION public.handle_community_leave();
REVOKE ALL ON FUNCTION public.handle_community_leave() FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.toggle_checklist_record(uuid,date,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_checklist_record(uuid,date,boolean) TO authenticated;
COMMIT;
