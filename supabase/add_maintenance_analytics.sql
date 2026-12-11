-- Apply after add_usage_analytics.sql and add_maintenance_mode.sql as DB owner.
BEGIN;
SELECT pg_catalog.pg_advisory_xact_lock(782160431);

CREATE TABLE IF NOT EXISTS public.maintenance_analytics_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL CHECK (isfinite(started_at)),
  ended_at timestamptz CHECK (isfinite(ended_at) AND ended_at > started_at),
  source text NOT NULL CHECK (source IN ('automatic', 'manual')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancellation_reason text,
  CHECK (ended_at IS NOT NULL OR source = 'automatic'),
  CHECK ((cancelled_at IS NULL AND cancelled_by IS NULL AND cancellation_reason IS NULL)
    OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND ended_at IS NOT NULL
      AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason)) BETWEEN 1 AND 300))
);
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_analytics_one_open
  ON public.maintenance_analytics_periods ((true)) WHERE source = 'automatic' AND ended_at IS NULL;
ALTER TABLE public.maintenance_analytics_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maintenance_analytics_periods FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.maintenance_analytics_periods TO authenticated;
DROP POLICY IF EXISTS "Operators read maintenance periods" ON public.maintenance_analytics_periods;
CREATE POLICY "Operators read maintenance periods" ON public.maintenance_analytics_periods
  FOR SELECT TO authenticated USING (public.is_operator((SELECT auth.uid())));
-- Control records must be writable internally even in locked mode; no public DML grants.
DROP TRIGGER IF EXISTS maintenance_write_guard ON public.maintenance_analytics_periods;

CREATE OR REPLACE FUNCTION public.lock_maintenance_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- BEFORE STATEMENT also serializes direct owner UPDATEs before they lock state rows.
  PERFORM pg_catalog.pg_advisory_xact_lock(782160431);
  RETURN NULL;
END;
$$;
CREATE OR REPLACE FUNCTION public.record_maintenance_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE transition_at timestamptz := clock_timestamp();
BEGIN
  IF OLD.mode = NEW.mode THEN RETURN NULL; END IF;
  IF OLD.mode = 'off' AND NEW.mode <> 'off' THEN
    INSERT INTO public.maintenance_analytics_periods(started_at, source, reason)
    VALUES (transition_at, 'automatic', '점검 모드 전환');
  ELSIF NEW.mode = 'off' THEN
    UPDATE public.maintenance_analytics_periods
    SET ended_at = greatest(transition_at, started_at + interval '1 microsecond')
    WHERE source = 'automatic' AND ended_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION '열린 점검 이력이 없습니다.'; END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_maintenance_transition(), public.record_maintenance_transition()
  FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS maintenance_transition_lock ON public.maintenance_state;
CREATE TRIGGER maintenance_transition_lock BEFORE UPDATE ON public.maintenance_state
  FOR EACH STATEMENT EXECUTE FUNCTION public.lock_maintenance_transition();
DROP TRIGGER IF EXISTS maintenance_transition_record ON public.maintenance_state;
CREATE TRIGGER maintenance_transition_record AFTER UPDATE ON public.maintenance_state
  FOR EACH ROW EXECUTE FUNCTION public.record_maintenance_transition();

CREATE OR REPLACE FUNCTION public.install_maintenance_guards() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname NOT IN ('maintenance_state','maintenance_test_accounts','maintenance_analytics_periods')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS maintenance_write_guard ON public.%I',t.relname);
    EXECUTE format('CREATE TRIGGER maintenance_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.guard_maintenance_write()',t.relname);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.install_maintenance_guards() FROM PUBLIC, anon, authenticated, service_role;


-- Never infer a past start when installing during an existing maintenance window.
INSERT INTO public.maintenance_analytics_periods(started_at, source, reason)
SELECT clock_timestamp(), 'automatic', '설치 시 진행 중인 점검 · 설치 시각부터 기록'
FROM public.maintenance_state WHERE id AND mode <> 'off'
AND NOT EXISTS (SELECT 1 FROM public.maintenance_analytics_periods WHERE source = 'automatic' AND ended_at IS NULL);

-- Stable ID makes reapplication preserve operator cancellation and avoid duplicate seeds.
INSERT INTO public.maintenance_analytics_periods(id, started_at, ended_at, source, reason)
VALUES ('20261212-0100-4000-8000-000000000001', '2026-12-12T01:00:00+09:00',
  '2026-12-12T02:20:00+09:00', 'manual', '서버 점검 및 기능 테스트')
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.register_maintenance_period(
  p_id uuid, p_start timestamptz, p_end timestamptz, p_reason text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_operator(auth.uid()) THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(782160431);
  IF (SELECT mode FROM public.maintenance_state WHERE id) IS DISTINCT FROM 'off' THEN
    RAISE EXCEPTION '정상 운영 중에만 점검 구간을 등록할 수 있습니다.';
  END IF;
  IF p_id IS NULL OR p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start >= p_end OR p_end > clock_timestamp() OR p_reason IS NULL
    OR length(btrim(p_reason)) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION '점검 시작·종료 시각과 사유를 확인해주세요.';
  END IF;
  INSERT INTO public.maintenance_analytics_periods(id, started_at, ended_at, source, reason, created_by)
  VALUES (p_id, p_start, p_end, 'manual', btrim(p_reason), auth.uid()) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.maintenance_analytics_periods
    WHERE id = p_id AND source = 'manual' AND created_by = auth.uid()
      AND started_at = p_start AND ended_at = p_end AND reason = btrim(p_reason) AND cancelled_at IS NULL) THEN
    RAISE EXCEPTION '이미 사용된 요청입니다. 새로고침 후 다시 등록해주세요.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_maintenance_period(p_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_operator(auth.uid()) THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(782160431);
  IF (SELECT mode FROM public.maintenance_state WHERE id) IS DISTINCT FROM 'off' THEN
    RAISE EXCEPTION '정상 운영 중에만 제외를 취소할 수 있습니다.';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION '취소 사유를 입력해주세요.';
  END IF;
  UPDATE public.maintenance_analytics_periods
    SET cancelled_at = clock_timestamp(), cancelled_by = auth.uid(), cancellation_reason = btrim(p_reason)
    WHERE id = p_id AND ended_at IS NOT NULL AND cancelled_at IS NULL;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.maintenance_analytics_periods
    WHERE id = p_id AND cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION '종료된 점검 구간을 확인해주세요.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_maintenance_periods(p_days integer DEFAULT 30, p_page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_start timestamptz; v_end timestamptz; result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_operator(auth.uid()) THEN RAISE insufficient_privilege; END IF;
  IF p_days IS NULL OR p_days NOT IN (7,30,90) OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Invalid period or page';
  END IF;
  v_start := (((now() AT TIME ZONE 'Asia/Seoul')::date - (p_days - 1))::timestamp AT TIME ZONE 'Asia/Seoul');
  v_end := (((now() AT TIME ZONE 'Asia/Seoul')::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul');
  SELECT jsonb_build_object(
    'ongoing', EXISTS (SELECT 1 FROM public.maintenance_analytics_periods WHERE source = 'automatic' AND ended_at IS NULL),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.started_at DESC, p.id DESC) FROM (
      SELECT * FROM public.maintenance_analytics_periods
      WHERE started_at < v_end AND (ended_at IS NULL OR ended_at > v_start)
      ORDER BY started_at DESC, id DESC LIMIT 21 OFFSET (p_page - 1) * 20
    ) p), '[]'::jsonb)) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.register_maintenance_period(uuid,timestamptz,timestamptz,text),
  public.cancel_maintenance_period(uuid,text), public.list_maintenance_periods(integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_maintenance_period(uuid,timestamptz,timestamptz,text),
  public.cancel_maintenance_period(uuid,text), public.list_maintenance_periods(integer,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_usage_summary(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_start timestamptz;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_operator(auth.uid()) THEN
    RAISE EXCEPTION '시스템 운영자 권한이 없습니다.';
  END IF;
  IF p_days NOT IN (7, 30, 90) THEN
    RAISE EXCEPTION 'Invalid period';
  END IF;
  v_start := (((now() AT TIME ZONE 'Asia/Seoul')::date - (p_days - 1))::timestamp AT TIME ZONE 'Asia/Seoul');

  WITH events AS MATERIALIZED (
    SELECT e.* FROM public.usage_events e WHERE e.created_at >= v_start
    AND NOT EXISTS (SELECT 1 FROM public.maintenance_analytics_periods m
      WHERE m.cancelled_at IS NULL AND e.created_at >= m.started_at
        AND (m.ended_at IS NULL OR e.created_at < m.ended_at))
  )
  SELECT jsonb_build_object(
    'maintenance_exclusions_applied', true,
    'maintenance_ongoing', EXISTS (SELECT 1 FROM public.maintenance_analytics_periods WHERE source = 'automatic' AND ended_at IS NULL),
    'visitors', (SELECT count(DISTINCT user_id) FROM events WHERE name = 'page_view'),
    'views', (SELECT count(*) FROM events WHERE name = 'page_view'),
    'failures', (SELECT count(*) FROM events WHERE name IN ('save_failed', 'delete_failed')),
    'pages', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.visitors DESC, p.count DESC)
      FROM (
        SELECT page, count(*) AS count, count(DISTINCT user_id) AS visitors
        FROM events WHERE name = 'page_view' GROUP BY page
      ) p
    ), '[]'::jsonb),
    'actions', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.count DESC)
      FROM (
        SELECT name, detail, count(*) AS count, count(DISTINCT user_id) AS users
        FROM events WHERE name <> 'page_view' GROUP BY name, detail
      ) a
    ), '[]'::jsonb),
    'daily', COALESCE((
      SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day DESC)
      FROM (
        SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS day,
          count(DISTINCT user_id) FILTER (WHERE name = 'page_view') AS visitors,
          count(*) FILTER (WHERE name = 'page_view') AS views,
          count(*) FILTER (WHERE name IN ('save_failed', 'delete_failed')) AS failures
        FROM events GROUP BY 1
      ) d
    ), '[]'::jsonb),
    'recent_failures', COALESCE((
      SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC)
      FROM (
        SELECT name, detail, page, created_at FROM events
        WHERE name IN ('save_failed', 'delete_failed')
        ORDER BY created_at DESC LIMIT 30
      ) f
    ), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

COMMIT;
