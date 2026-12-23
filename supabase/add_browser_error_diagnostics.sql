-- Apply after add_error_records.sql. Reapplicable; existing rows are unchanged.
BEGIN;
CREATE TABLE IF NOT EXISTS public.app_error_observations (
  event_id uuid PRIMARY KEY,
  reference text NOT NULL REFERENCES public.app_errors(reference) ON DELETE CASCADE,
  actor uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('error','recovery')),
  observed_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND octet_length(data::text)<=4096)
);
CREATE INDEX IF NOT EXISTS app_error_observations_reference ON public.app_error_observations(reference,observed_at);
CREATE INDEX IF NOT EXISTS app_error_observations_actor ON public.app_error_observations(actor,received_at);
CREATE UNIQUE INDEX IF NOT EXISTS app_error_observations_initial ON public.app_error_observations(reference,actor) WHERE kind='error';
ALTER TABLE public.app_error_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_error_observations FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.app_error_observations TO authenticated;
GRANT ALL ON public.app_error_observations TO service_role;
DROP POLICY IF EXISTS operator_observation_read ON public.app_error_observations;
CREATE POLICY operator_observation_read ON public.app_error_observations FOR SELECT TO authenticated USING(public.is_operator((SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.record_browser_error(p_record jsonb,p_actor uuid,p_event_id uuid,p_diagnostic jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_actor IS NULL OR p_event_id IS NULL OR p_record->>'source' IS DISTINCT FROM 'browser'
    OR p_diagnostic IS NULL OR jsonb_typeof(p_diagnostic)<>'object' OR octet_length(p_diagnostic::text)>4096 THEN RAISE EXCEPTION 'Invalid browser diagnostic'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,9234));
  IF NOT EXISTS(SELECT 1 FROM public.app_error_observations WHERE reference=p_record->>'reference' AND actor=p_actor AND kind='error')
    AND (SELECT count(*) FROM public.app_error_observations WHERE actor=p_actor AND kind='error' AND received_at>now()-interval '1 hour')>=60 THEN RETURN false; END IF;
  IF NOT public.record_app_error(p_record,p_actor) THEN RETURN false; END IF;
  INSERT INTO public.app_error_observations(event_id,reference,actor,kind,observed_at,data)
    VALUES(p_event_id,p_record->>'reference',p_actor,'error',(p_record->>'timestamp')::timestamptz,p_diagnostic) ON CONFLICT DO NOTHING;
  RETURN EXISTS(SELECT 1 FROM public.app_error_observations WHERE reference=p_record->>'reference' AND actor=p_actor AND kind='error');
END $$;

CREATE OR REPLACE FUNCTION public.record_error_recovery(p_reference text,p_event_id uuid,p_actor uuid,p_event jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t timestamptz; outcome text:=p_event->>'outcome'; method text:=p_event->>'method';
BEGIN
  IF p_actor IS NULL OR p_event_id IS NULL OR p_event IS NULL OR jsonb_typeof(p_event)<>'object'
    OR octet_length(p_event::text)>4096 OR coalesce(p_reference,'') !~* '^FL-(temporary|configuration|unexpected)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(method,'') NOT IN ('retry','reload','action_retry')
    OR coalesce(outcome,'') NOT IN ('started','error_again','page_rendered','action_succeeded','action_rejected','redirected','left_page')
    OR (method='action_retry' AND outcome='page_rendered') OR (method<>'action_retry' AND outcome IN ('action_succeeded','action_rejected','redirected'))
    OR coalesce(p_event->>'attemptId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(p_event->>'pageId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_event) k WHERE k NOT IN ('timestamp','pageId','attemptId','method','outcome','diagnostics')) THEN RAISE EXCEPTION 'Invalid recovery event'; END IF;
  t:=(p_event->>'timestamp')::timestamptz;
  IF t IS NULL OR t<now()-interval '1 day' OR t>now()+interval '1 minute' THEN RAISE EXCEPTION 'Invalid recovery time'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,9234));
  IF NOT EXISTS(SELECT 1 FROM public.app_error_observations WHERE reference=p_reference AND actor=p_actor AND kind='error' AND data->>'pageId'=p_event->>'pageId') THEN RETURN 'missing'; END IF;
  IF EXISTS(SELECT 1 FROM public.app_error_observations WHERE event_id=p_event_id AND actor=p_actor AND reference=p_reference) THEN RETURN 'stored'; END IF;
  IF (SELECT count(*) FROM public.app_error_observations WHERE reference=p_reference AND actor=p_actor AND kind='recovery')>=12 THEN RETURN 'limited'; END IF;
  IF outcome<>'started' AND NOT EXISTS(SELECT 1 FROM public.app_error_observations WHERE reference=p_reference AND actor=p_actor AND kind='recovery'
    AND data->>'attemptId'=p_event->>'attemptId' AND data->>'method'=method AND data->>'outcome'='started' AND observed_at<=t) THEN RETURN 'missing'; END IF;
  INSERT INTO public.app_error_observations(event_id,reference,actor,kind,observed_at,data) VALUES(p_event_id,p_reference,p_actor,'recovery',t,p_event) ON CONFLICT DO NOTHING;
  RETURN 'stored';
END $$;
REVOKE ALL ON FUNCTION public.record_browser_error(jsonb,uuid,uuid,jsonb),public.record_error_recovery(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_browser_error(jsonb,uuid,uuid,jsonb),public.record_error_recovery(text,uuid,uuid,jsonb) TO service_role;
COMMIT;
