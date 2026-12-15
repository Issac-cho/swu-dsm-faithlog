-- Apply only after the closure migration, tests and application deployment are ready.
-- Existing pg_cron is required; no paid Vercel plan or browser-triggered delete is needed.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  RAISE EXCEPTION 'pg_cron must be installed and available before enabling closure reservations';
 END IF;
END $$;
SELECT cron.schedule('faithlog-community-closures','*/5 * * * *','SELECT public.process_community_closures();');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='faithlog-community-closures' AND active AND schedule='*/5 * * * *') THEN
  RAISE EXCEPTION 'Closure worker is not ready';
 END IF;
 UPDATE public.community_closure_runtime SET ready=true WHERE id;
END $$;
COMMIT;
