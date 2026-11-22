BEGIN;

ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS talent_start_date date;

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

COMMIT;
