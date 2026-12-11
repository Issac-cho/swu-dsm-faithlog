BEGIN;

ALTER TABLE public.app_errors ADD COLUMN IF NOT EXISTS job_recovered_at timestamptz;

-- Recovery metadata must not enqueue another error alert.
DO $$ BEGIN
  IF to_regprocedure('public.capture_error_alert()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS capture_error_alert ON public.app_errors;
    CREATE TRIGGER capture_error_alert AFTER INSERT OR UPDATE OF record ON public.app_errors
      FOR EACH ROW EXECUTE FUNCTION public.capture_error_alert();
  END IF;
END $$;

-- Update only existing job failures; successful runs are not new incidents.
CREATE OR REPLACE FUNCTION public.mark_error_job_recovered(p_operation text, p_started_at timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE changed integer;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('cron.enqueue_prayer_notifications','cron.enqueue_notification_items','cron.enqueue_checklist_alarms','cron.enqueue_operator_digest')
    OR p_started_at IS NULL OR p_started_at<now()-interval '1 day' OR p_started_at>now()+interval '1 minute' THEN
    RAISE EXCEPTION 'Invalid job diagnostic';
  END IF;
  UPDATE public.app_errors SET job_recovered_at=clock_timestamp()
  WHERE (record->>'operation'=p_operation OR (p_operation='cron.enqueue_operator_digest' AND record->>'operation'='operatorDigest.enqueue'))
    AND occurred_at<=p_started_at AND job_recovered_at IS NULL
    AND record->>'source'<>'browser';
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_error_job_recovered(text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mark_error_job_recovered(text,timestamptz) TO service_role;

COMMIT;
