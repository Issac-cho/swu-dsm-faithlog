BEGIN;

CREATE TABLE IF NOT EXISTS public.app_errors (
  reference text PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  record jsonb NOT NULL CHECK (jsonb_typeof(record) = 'object' AND octet_length(record::text) <= 16000),
  sources text[] NOT NULL,
  client_actor uuid
);
CREATE INDEX IF NOT EXISTS app_errors_occurred_idx ON public.app_errors(occurred_at DESC, reference);
CREATE INDEX IF NOT EXISTS app_errors_actor_idx ON public.app_errors(client_actor, received_at DESC) WHERE client_actor IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_errors_digest_idx ON public.app_errors((record->>'digest'));
ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_errors FROM anon, authenticated;
GRANT SELECT ON public.app_errors TO authenticated;
GRANT ALL ON public.app_errors TO service_role;
DROP POLICY IF EXISTS operator_error_read ON public.app_errors;
CREATE POLICY operator_error_read ON public.app_errors FOR SELECT TO authenticated
  USING (public.is_operator((SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.record_app_error(p_record jsonb, p_actor uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_source text := p_record->>'source'; v_time timestamptz;
BEGIN
  IF p_record IS NULL OR jsonb_typeof(p_record)<>'object' OR octet_length(p_record::text)>16000
    OR (p_record->>'version') IS DISTINCT FROM '1' OR (p_record->>'event') IS DISTINCT FROM 'application_error'
    OR coalesce(p_record->>'reference','') !~* '^FL-(temporary|configuration|unexpected)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(v_source,'') NOT IN ('server','action','api','job','middleware','browser')
    OR coalesce(p_record->>'category','') NOT IN ('validation','authentication','forbidden','not_found','conflict','temporary','configuration','unexpected')
    OR coalesce(p_record->>'severity','') NOT IN ('warning','error')
    OR length(coalesce(p_record->>'operation','')) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Invalid error record';
  END IF;
  v_time := (p_record->>'timestamp')::timestamptz;
  IF v_time IS NULL OR v_time<now()-interval '1 day' OR v_time>now()+interval '1 minute' THEN RAISE EXCEPTION 'Invalid error time'; END IF;
  -- Only the authenticated collection endpoint supplies browser records. Browser data
  -- may never replace authoritative server diagnostics for the same reference.
  IF v_source='browser' THEN
    IF p_actor IS NULL THEN RAISE EXCEPTION 'Missing client actor'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,9234));
    IF NOT EXISTS(SELECT 1 FROM public.app_errors WHERE reference=p_record->>'reference')
      AND (SELECT count(*) FROM public.app_errors WHERE client_actor=p_actor AND received_at>now()-interval '1 hour')>=60 THEN RETURN false; END IF;
  END IF;
  INSERT INTO public.app_errors(reference,occurred_at,record,sources,client_actor)
  VALUES(p_record->>'reference',v_time,p_record,ARRAY[v_source],CASE WHEN v_source='browser' THEN p_actor ELSE NULL END)
  ON CONFLICT(reference) DO UPDATE SET
    received_at=now(),
    sources=ARRAY(SELECT DISTINCT unnest(public.app_errors.sources || EXCLUDED.sources)),
    record=CASE
      WHEN public.app_errors.record->>'source'='browser' AND v_source<>'browser' THEN EXCLUDED.record
      WHEN public.app_errors.record->>'source'<>'browser' AND v_source='browser' THEN public.app_errors.record
      ELSE jsonb_strip_nulls(EXCLUDED.record || public.app_errors.record || jsonb_build_object(
        'route',coalesce(public.app_errors.record->>'route',EXCLUDED.record->>'route'),
        'stack',coalesce(public.app_errors.record->'stack',EXCLUDED.record->'stack')))
      END;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_app_error(jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_app_error(jsonb,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_app_errors()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM public.app_errors WHERE occurred_at<now()-interval '30 days';
  GET DIAGNOSTICS removed=ROW_COUNT;
  RETURN removed;
END;
$$;
REVOKE ALL ON FUNCTION public.prune_app_errors() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prune_app_errors() TO service_role;

COMMIT;
