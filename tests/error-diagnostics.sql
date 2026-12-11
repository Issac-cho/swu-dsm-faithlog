-- Fresh isolated local database ONLY. Baseline tests create and validate the error store.
\set ON_ERROR_STOP on
\ir error-records.sql
-- Stand in for the existing alert trigger: recovery must never invoke it.
CREATE FUNCTION public.capture_error_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.job_recovered_at IS DISTINCT FROM OLD.job_recovered_at THEN
  RAISE EXCEPTION 'recovery invoked error alert capture';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER capture_error_alert AFTER UPDATE ON public.app_errors
 FOR EACH ROW EXECUTE FUNCTION public.capture_error_alert();
\ir ../supabase/add_error_diagnostics.sql
\ir ../supabase/add_error_diagnostics.sql
BEGIN;
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; before_count integer; recovered text; BEGIN
 r:=jsonb_build_object('version',1,'event','application_error','source','job','category','temporary','severity','error',
   'timestamp',now()-interval '5 seconds','operation','cron.enqueue_operator_digest');
 PERFORM public.record_app_error(r || '{"reference":"FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}'::jsonb);
 PERFORM public.record_app_error(r || jsonb_build_object('reference','FL-temporary-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','timestamp',now()+interval '5 seconds'));
 PERFORM public.record_app_error(r || '{"reference":"FL-temporary-cccccccc-cccc-4ccc-8ccc-cccccccccccc","operation":"cron.send_push"}'::jsonb);
 PERFORM public.record_app_error(r || '{"reference":"FL-temporary-dddddddd-dddd-4ddd-8ddd-dddddddddddd","source":"browser"}'::jsonb,'a0000000-0000-4000-8000-000000000001');
 PERFORM public.record_app_error(r || '{"reference":"FL-temporary-eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee","source":"action","operation":"operatorDigest.enqueue"}'::jsonb);
 SELECT count(*) INTO before_count FROM public.app_errors;
 IF public.mark_error_job_recovered('cron.enqueue_operator_digest',now())<>2 THEN RAISE EXCEPTION 'recovery did not match the exact prior stage and legacy alias'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_errors WHERE reference IN ('FL-temporary-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','FL-temporary-cccccccc-cccc-4ccc-8ccc-cccccccccccc','FL-temporary-dddddddd-dddd-4ddd-8ddd-dddddddddddd') AND job_recovered_at IS NOT NULL) THEN RAISE EXCEPTION 'marked a later, unrelated or untrusted failure as recovered'; END IF;
 SELECT job_recovered_at::text INTO recovered FROM public.app_errors WHERE reference='FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 IF recovered IS NULL THEN RAISE EXCEPTION 'recovery time missing'; END IF;
 IF public.mark_error_job_recovered('cron.enqueue_operator_digest',now())<>0 THEN RAISE EXCEPTION 'repeated success rewrote recovery'; END IF;
 PERFORM public.record_app_error(r || '{"reference":"FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","source":"server"}'::jsonb);
 IF (SELECT job_recovered_at::text FROM public.app_errors WHERE reference='FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') IS DISTINCT FROM recovered THEN RAISE EXCEPTION 'later observation erased recovery'; END IF;
 IF (SELECT count(*) FROM public.app_errors)<>before_count THEN RAISE EXCEPTION 'success created an incident'; END IF;
 BEGIN
  PERFORM public.mark_error_job_recovered('unapproved-job',now());
  RAISE EXCEPTION 'test: unknown operation accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Invalid job diagnostic' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.mark_error_job_recovered(text,timestamptz)','execute') THEN RAISE EXCEPTION 'member can forge recovery'; END IF;
 IF has_function_privilege('anon','public.mark_error_job_recovered(text,timestamptz)','execute') THEN RAISE EXCEPTION 'anonymous can forge recovery'; END IF;
END $$;
ROLLBACK;
