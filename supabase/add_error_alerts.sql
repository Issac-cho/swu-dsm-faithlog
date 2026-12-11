-- Apply after add_error_records.sql and add_notification_types.sql. Safe to reapply.
BEGIN;
CREATE TABLE IF NOT EXISTS public.error_alert_preferences (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false, enabled_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.error_alert_groups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), fingerprint text NOT NULL, bucket timestamptz NOT NULL,
 browser boolean NOT NULL, operation text NOT NULL, category text NOT NULL,
 UNIQUE(fingerprint,bucket)
);
CREATE TABLE IF NOT EXISTS public.error_alert_members (
 reference text PRIMARY KEY REFERENCES public.app_errors(reference) ON DELETE CASCADE,
 group_id uuid NOT NULL REFERENCES public.error_alert_groups(id) ON DELETE CASCADE,
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS error_alert_members_group ON public.error_alert_members(group_id);
CREATE TABLE IF NOT EXISTS public.error_alert_rounds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), group_id uuid NOT NULL REFERENCES public.error_alert_groups(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, preference_epoch timestamptz NOT NULL,
 phase text NOT NULL CHECK(phase IN ('first','summary')), reference text NOT NULL,
 occurrences integer NOT NULL, occurred_at timestamptz NOT NULL,
 available_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','limited','no_device','expired')),
 quota_at timestamptz, UNIQUE(group_id,user_id,phase)
);
CREATE INDEX IF NOT EXISTS error_alert_quota ON public.error_alert_rounds(user_id,quota_at) WHERE quota_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.error_alert_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), round_id uuid NOT NULL REFERENCES public.error_alert_rounds(id) ON DELETE CASCADE,
 device_id uuid REFERENCES public.push_devices(id) ON DELETE SET NULL, device_version timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','failed','gone','skipped','expired','unknown')),
 token uuid, claimed_at timestamptz, attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(), code text,
 UNIQUE(round_id,device_id)
);
CREATE INDEX IF NOT EXISTS error_alert_pending ON public.error_alert_deliveries(next_attempt_at,id) WHERE state='pending';
CREATE TABLE IF NOT EXISTS public.error_alert_worker (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), last_started_at timestamptz, last_finished_at timestamptz, failed boolean NOT NULL DEFAULT false
);
INSERT INTO public.error_alert_worker(singleton) VALUES(true) ON CONFLICT DO NOTHING;

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['error_alert_preferences','error_alert_groups','error_alert_members','error_alert_rounds','error_alert_deliveries','error_alert_worker'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.set_error_alert_preference(p_enabled boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.is_operator(auth.uid()) OR NOT public.notification_account_active(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 IF p_enabled IS NULL THEN RAISE EXCEPTION '수신 설정을 확인해주세요.'; END IF;
 INSERT INTO public.error_alert_preferences(user_id,enabled,enabled_at) VALUES(auth.uid(),p_enabled,clock_timestamp())
 ON CONFLICT(user_id) DO UPDATE SET enabled=EXCLUDED.enabled,
 enabled_at=CASE WHEN EXCLUDED.enabled AND NOT error_alert_preferences.enabled THEN EXCLUDED.enabled_at ELSE error_alert_preferences.enabled_at END;
 -- Revocation must invalidate already queued work, even if the account later opts in again.
 IF NOT p_enabled THEN
  UPDATE public.error_alert_deliveries d SET state='skipped' FROM public.error_alert_rounds r
  WHERE d.round_id=r.id AND r.user_id=auth.uid() AND d.state='pending';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.capture_error_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g uuid; old_group uuid; v_browser boolean; v_fingerprint text; v_bucket timestamptz;
BEGIN
 -- This entire block is a subtransaction: monitoring failure cannot roll back the original record.
 BEGIN
  IF NEW.record->>'severity'<>'error' OR NEW.record->>'category' NOT IN ('temporary','configuration','unexpected')
    OR NEW.record->>'code'='offline' OR NEW.record->>'operation' ~ '^(errorAlerts\.|operator\.errorAlerts|cron\.error_alerts)'
    OR NEW.occurred_at<now()-interval '15 minutes'
    OR NOT EXISTS(SELECT 1 FROM public.error_alert_preferences p WHERE p.enabled AND public.is_operator(p.user_id) AND public.notification_account_active(p.user_id)
      AND p.enabled_at<=NEW.occurred_at AND p.enabled_at<=NEW.received_at) THEN RETURN NEW; END IF;
  v_browser:=NEW.record->>'source'='browser';
  SELECT group_id INTO old_group FROM public.error_alert_members WHERE reference=NEW.reference;
  IF old_group IS NOT NULL THEN
   -- Only an authoritative server upgrade before a round was queued can move a browser observation.
   IF v_browser OR NOT (SELECT browser FROM public.error_alert_groups WHERE id=old_group)
     OR EXISTS(SELECT 1 FROM public.error_alert_rounds WHERE group_id=old_group) THEN RETURN NEW; END IF;
   DELETE FROM public.error_alert_members WHERE reference=NEW.reference;
  END IF;
  v_fingerprint:=md5(jsonb_build_array(v_browser,NEW.record->>'operation',NEW.record->>'category',
    coalesce(NEW.record->>'route',''),CASE WHEN coalesce(NEW.record->>'code','') ~ '^[a-zA-Z0-9_]{1,40}$' THEN NEW.record->>'code' ELSE '' END)::text);
  v_bucket:=date_bin(interval '10 minutes',NEW.occurred_at,'2000-01-01 00:00:00+00'::timestamptz);
  INSERT INTO public.error_alert_groups(fingerprint,bucket,browser,operation,category)
  VALUES(v_fingerprint,v_bucket,v_browser,NEW.record->>'operation',NEW.record->>'category')
  ON CONFLICT(fingerprint,bucket) DO UPDATE SET fingerprint=EXCLUDED.fingerprint RETURNING id INTO g;
  INSERT INTO public.error_alert_members(reference,group_id) VALUES(NEW.reference,g) ON CONFLICT DO NOTHING;
 EXCEPTION WHEN OTHERS THEN RAISE LOG 'error_alert_capture_failed';
 END;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS capture_error_alert ON public.app_errors;
CREATE TRIGGER capture_error_alert AFTER INSERT OR UPDATE OF record ON public.app_errors FOR EACH ROW EXECUTE FUNCTION public.capture_error_alert();

CREATE OR REPLACE FUNCTION public.enqueue_error_alerts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item record; pref record; phase text; amount integer; representative text; happened timestamptz; received timestamptz;
 available timestamptz; round_id uuid; first_amount integer; added integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(842017301) THEN RETURN 0; END IF;
 UPDATE public.error_alert_worker SET last_started_at=clock_timestamp() WHERE singleton;
 UPDATE public.error_alert_deliveries SET state='unknown',code='lease_expired' WHERE state='sending' AND claimed_at<now()-interval '1 minute';
 UPDATE public.error_alert_deliveries d SET state='expired' FROM public.error_alert_rounds r
 WHERE d.round_id=r.id AND d.state='pending' AND r.expires_at<=now();
 FOR item IN SELECT * FROM public.error_alert_groups WHERE bucket>now()-interval '1 hour' ORDER BY bucket,id LOOP
  FOR pref IN SELECT * FROM public.error_alert_preferences p WHERE enabled AND public.is_operator(p.user_id) AND public.notification_account_active(p.user_id) LOOP
   SELECT count(*),min(e.reference),min(e.occurred_at),min(m.received_at) INTO amount,representative,happened,received
    FROM public.error_alert_members m JOIN public.app_errors e ON e.reference=m.reference
    WHERE m.group_id=item.id AND e.occurred_at>=pref.enabled_at AND m.received_at>=pref.enabled_at;
   IF amount=0 THEN CONTINUE; END IF;
   FOREACH phase IN ARRAY ARRAY['first','summary'] LOOP
    SELECT occurrences INTO first_amount FROM public.error_alert_rounds WHERE group_id=item.id AND user_id=pref.user_id AND error_alert_rounds.phase='first';
    IF phase='summary' AND (now()<item.bucket+interval '10 minutes' OR first_amount IS NULL OR amount<=first_amount) THEN CONTINUE; END IF;
    available:=CASE WHEN phase='summary' THEN item.bucket+interval '10 minutes' ELSE received+CASE WHEN item.browser THEN interval '2 minutes' ELSE interval '0' END END;
    IF available>clock_timestamp() THEN CONTINUE; END IF;
    INSERT INTO public.error_alert_rounds(group_id,user_id,preference_epoch,phase,reference,occurrences,occurred_at,available_at,expires_at,state)
    VALUES(item.id,pref.user_id,pref.enabled_at,phase,representative,amount,happened,available,available+interval '15 minutes',CASE WHEN available+interval '15 minutes'<=now() THEN 'expired' ELSE 'pending' END)
    ON CONFLICT DO NOTHING RETURNING id INTO round_id;
    IF round_id IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.error_alert_deliveries(round_id,device_id,device_version)
     SELECT round_id,d.id,d.updated_at FROM public.push_devices d WHERE d.user_id=pref.user_id AND d.active AND available+interval '15 minutes'>now();
    IF NOT FOUND THEN UPDATE public.error_alert_rounds SET state=CASE WHEN expires_at<=now() THEN 'expired' ELSE 'no_device' END WHERE id=round_id; END IF;
    added:=added+1;
   END LOOP;
  END LOOP;
 END LOOP;
 RETURN added;
END $$;

CREATE OR REPLACE FUNCTION public.claim_error_alert() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job record; r public.error_alert_rounds; g public.error_alert_groups; dev public.push_devices;
 pref public.error_alert_preferences; claim uuid:=gen_random_uuid(); total integer; browsers integer; scanned integer;
BEGIN
 FOR scanned IN 1..100 LOOP
  SELECT d.* INTO job FROM public.error_alert_deliveries d WHERE state='pending' AND next_attempt_at<=now()
   ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.error_alert_rounds WHERE id=job.round_id;
  PERFORM pg_advisory_xact_lock(hashtextextended(r.user_id::text,842017302));
  SELECT * INTO r FROM public.error_alert_rounds WHERE id=job.round_id;
  SELECT * INTO g FROM public.error_alert_groups WHERE id=r.group_id;
  SELECT * INTO pref FROM public.error_alert_preferences WHERE user_id=r.user_id;
  SELECT * INTO dev FROM public.push_devices WHERE id=job.device_id;
  IF r.expires_at<=now() THEN
   UPDATE public.error_alert_deliveries SET state='expired' WHERE id=job.id; CONTINUE;
  END IF;
  IF r.state<>'pending' OR pref.user_id IS NULL OR NOT pref.enabled OR pref.enabled_at<>r.preference_epoch OR NOT public.is_operator(r.user_id) OR NOT public.notification_account_active(r.user_id)
   OR dev.id IS NULL OR NOT dev.active OR dev.user_id<>r.user_id OR dev.updated_at<>job.device_version THEN
   UPDATE public.error_alert_deliveries SET state='skipped' WHERE id=job.id; CONTINUE;
  END IF;
  IF r.quota_at IS NULL THEN
   SELECT count(*),count(*) FILTER(WHERE eg.browser) INTO total,browsers FROM public.error_alert_rounds er
    JOIN public.error_alert_groups eg ON eg.id=er.group_id WHERE er.user_id=r.user_id AND er.quota_at>now()-interval '1 hour';
   IF total>=20 OR (g.browser AND browsers>=3) THEN
    UPDATE public.error_alert_rounds SET state='limited' WHERE id=r.id;
    UPDATE public.error_alert_deliveries SET state='skipped',code='rate_limited' WHERE id=job.id; CONTINUE;
   END IF;
   UPDATE public.error_alert_rounds SET quota_at=clock_timestamp() WHERE id=r.id;
  END IF;
  UPDATE public.error_alert_deliveries SET state='sending',token=claim,claimed_at=clock_timestamp(),attempts=attempts+1 WHERE id=job.id;
  RETURN jsonb_build_object('id',job.id,'token',claim,'endpoint',dev.endpoint,'keys',dev.keys,'expires_at',r.expires_at,
   'round',r.id,'reference',r.reference,'occurrences',r.occurrences,'occurred_at',r.occurred_at,'browser',g.browser,'operation',g.operation,'category',g.category,'phase',r.phase);
 END LOOP;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.finish_error_alert(p_id uuid,p_token uuid,p_result text,p_code text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.error_alert_deliveries; r public.error_alert_rounds; next_time timestamptz;
BEGIN
 IF p_result IS NULL OR p_result NOT IN ('accepted','gone','retry','failed','unknown') THEN RAISE EXCEPTION 'Invalid result'; END IF;
 SELECT * INTO job FROM public.error_alert_deliveries WHERE id=p_id AND token=p_token AND state='sending' FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO r FROM public.error_alert_rounds WHERE id=job.round_id;
 next_time:=now()+CASE WHEN job.attempts=1 THEN interval '1 minute' ELSE interval '3 minutes' END;
 UPDATE public.error_alert_deliveries SET state=CASE WHEN p_result='retry' AND job.attempts<3 AND next_time<r.expires_at THEN 'pending'
  WHEN p_result='retry' THEN 'failed' ELSE p_result END, next_attempt_at=next_time,
  code=CASE WHEN p_code ~ '^[a-zA-Z0-9_]{1,40}$' THEN p_code ELSE NULL END WHERE id=job.id;
 IF p_result='gone' THEN UPDATE public.push_devices SET active=false WHERE id=job.device_id AND user_id=r.user_id AND updated_at=job.device_version; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.finish_error_alert_worker(p_failed boolean) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 UPDATE public.error_alert_worker SET last_finished_at=clock_timestamp(),failed=p_failed WHERE singleton;
$$;

CREATE OR REPLACE FUNCTION public.error_alert_status() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.is_operator(auth.uid()) OR NOT public.notification_account_active(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 RETURN jsonb_build_object('enabled',coalesce((SELECT enabled FROM public.error_alert_preferences WHERE user_id=auth.uid()),false),
  'worker',(SELECT to_jsonb(w) - 'singleton' FROM public.error_alert_worker w WHERE singleton),
  'states',(SELECT coalesce(jsonb_object_agg(state,n),'{}'::jsonb) FROM (SELECT d.state,count(*) n FROM public.error_alert_deliveries d
   JOIN public.error_alert_rounds r ON r.id=d.round_id WHERE r.user_id=auth.uid() AND r.created_at>now()-interval '1 day' GROUP BY d.state) s),
  'limited',(SELECT count(*) FROM public.error_alert_rounds WHERE user_id=auth.uid() AND created_at>now()-interval '1 day' AND state='limited'),
  'devices',(SELECT count(*) FROM public.push_devices WHERE user_id=auth.uid() AND active));
END $$;

CREATE OR REPLACE FUNCTION public.prune_app_errors() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE removed integer;
BEGIN
 DELETE FROM public.app_errors WHERE occurred_at<now()-interval '30 days'; GET DIAGNOSTICS removed=ROW_COUNT;
 DELETE FROM public.error_alert_groups WHERE bucket<now()-interval '30 days';
 RETURN removed;
END $$;

REVOKE ALL ON FUNCTION public.set_error_alert_preference(boolean),public.error_alert_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_error_alert_preference(boolean),public.error_alert_status() TO authenticated;
REVOKE ALL ON FUNCTION public.capture_error_alert(),public.enqueue_error_alerts(),public.claim_error_alert(),public.finish_error_alert(uuid,uuid,text,text),public.finish_error_alert_worker(boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_error_alerts(),public.claim_error_alert(),public.finish_error_alert(uuid,uuid,text,text),public.finish_error_alert_worker(boolean) TO service_role;
COMMIT;
