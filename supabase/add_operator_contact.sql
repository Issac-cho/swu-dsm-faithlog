-- Apply after add_notification_types.sql and add_checklist_rank_alarms.sql.
BEGIN;
CREATE TABLE public.operator_posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK(kind IN ('update','notice')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 100), body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 20000),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','published','hidden')),
 author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 published_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.operator_posts(published_at DESC) WHERE state='published';
CREATE TABLE public.operator_inquiries (
 id uuid PRIMARY KEY, sender_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 100), body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 5000),
 sender jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz, read_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX ON public.operator_inquiries(created_at DESC);
CREATE INDEX ON public.operator_inquiries(created_at DESC) WHERE read_at IS NULL;
CREATE TABLE public.operator_contact_preferences (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE public.operator_digest_runs (slot timestamptz PRIMARY KEY, unread integer NOT NULL);
CREATE TABLE public.operator_digest_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slot timestamptz NOT NULL REFERENCES public.operator_digest_runs(slot) ON DELETE CASCADE,
 device_id uuid REFERENCES public.push_devices(id) ON DELETE SET NULL, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','failed','skipped','unknown')),
 token uuid, claimed_at timestamptz, code text, attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(), UNIQUE(slot,device_id)
);
ALTER TABLE public.operator_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_contact_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_digest_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_digest_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operator_posts,public.operator_inquiries,public.operator_contact_preferences,public.operator_digest_runs,public.operator_digest_deliveries FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.operator_posts,public.operator_inquiries,public.operator_contact_preferences,public.operator_digest_runs,public.operator_digest_deliveries TO service_role;
GRANT SELECT ON public.operator_posts,public.operator_inquiries,public.operator_contact_preferences TO authenticated;
CREATE POLICY post_reader ON public.operator_posts FOR SELECT TO authenticated USING(state='published' OR public.is_operator(auth.uid()));
CREATE POLICY inquiry_reader ON public.operator_inquiries FOR SELECT TO authenticated USING(public.is_operator(auth.uid()));
CREATE POLICY contact_preference_reader ON public.operator_contact_preferences FOR SELECT TO authenticated USING(user_id=auth.uid() AND public.is_operator(auth.uid()));

CREATE FUNCTION public.submit_operator_inquiry(p_id uuid,p_title text,p_body text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); snapshot jsonb; existing uuid;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 IF p_id IS NULL OR p_title IS NULL OR p_body IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 100 OR length(btrim(p_body)) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION '제목과 본문을 확인해주세요.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(uid::text,7213));
 SELECT sender_id INTO existing FROM public.operator_inquiries WHERE id=p_id;
 IF FOUND THEN
  IF existing=uid THEN RETURN p_id; END IF;
  RAISE EXCEPTION '이미 사용 중인 요청입니다.';
 END IF;
 IF EXISTS(SELECT 1 FROM public.operator_inquiries WHERE sender_id=uid AND created_at>now()-interval '1 minute') THEN RAISE EXCEPTION '잠시 후 다시 보내주세요. 문의는 1분 간격으로 보낼 수 있습니다.'; END IF;
 IF (SELECT count(*) FROM public.operator_inquiries WHERE sender_id=uid AND (created_at AT TIME ZONE 'Asia/Seoul')::date=(now() AT TIME ZONE 'Asia/Seoul')::date)>=20 THEN RAISE EXCEPTION '오늘 접수 한도에 도달했습니다. 내일 다시 보내주세요.'; END IF;
 SELECT jsonb_build_object('email',coalesce(u.email,''),'nickname',coalesce(p.name,''),'communities',
  (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'role',m.role) ORDER BY c.name,c.id),'[]'::jsonb)
   FROM public.community_memberships m JOIN public.communities c ON c.id=m.community_id WHERE m.user_id=uid))
 INTO snapshot FROM auth.users u LEFT JOIN public.profiles p ON p.id=u.id WHERE u.id=uid;
 IF snapshot IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 INSERT INTO public.operator_inquiries(id,sender_id,title,body,sender) VALUES(p_id,uid,btrim(p_title),btrim(p_body),snapshot);
 RETURN p_id;
END; $$;

CREATE FUNCTION public.save_operator_post(p_id uuid,p_kind text,p_title text,p_body text,p_state text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.is_operator(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('update','notice') OR p_state IS NULL OR p_state NOT IN ('draft','published','hidden') OR p_title IS NULL OR p_body IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 100 OR length(btrim(p_body)) NOT BETWEEN 1 AND 20000 THEN RAISE EXCEPTION '제목과 본문을 확인해주세요.'; END IF;
 INSERT INTO public.operator_posts(id,kind,title,body,state,author_id,published_at)
 VALUES(p_id,p_kind,btrim(p_title),btrim(p_body),p_state,auth.uid(),CASE WHEN p_state='published' THEN now() END)
 ON CONFLICT(id) DO UPDATE SET kind=EXCLUDED.kind,title=EXCLUDED.title,body=EXCLUDED.body,
 state=CASE WHEN operator_posts.published_at IS NOT NULL AND p_state='draft' THEN 'hidden' ELSE p_state END,
 published_at=coalesce(operator_posts.published_at,EXCLUDED.published_at),updated_at=clock_timestamp();
 RETURN p_id;
END; $$;
CREATE FUNCTION public.delete_operator_draft(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.is_operator(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 DELETE FROM public.operator_posts WHERE id=p_id AND published_at IS NULL AND state='draft';
 IF NOT FOUND THEN RAISE EXCEPTION '초안만 삭제할 수 있습니다.'; END IF;
END; $$;
CREATE FUNCTION public.read_operator_inquiry(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.is_operator(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 UPDATE public.operator_inquiries SET read_at=coalesce(read_at,now()),read_by=coalesce(read_by,auth.uid()) WHERE id=p_id RETURNING to_jsonb(operator_inquiries.*) INTO result;
 IF result IS NULL THEN RAISE EXCEPTION '문의를 찾을 수 없습니다.'; END IF;
 RETURN result;
END; $$;
CREATE FUNCTION public.set_operator_contact_preference(p_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.is_operator(auth.uid()) THEN RAISE EXCEPTION '운영자 권한이 필요합니다.'; END IF;
 IF p_enabled IS NULL THEN RAISE EXCEPTION '수신 설정을 확인해주세요.'; END IF;
 INSERT INTO public.operator_contact_preferences(user_id,enabled) VALUES(auth.uid(),p_enabled) ON CONFLICT(user_id) DO UPDATE SET enabled=EXCLUDED.enabled;
END; $$;

-- Every UTC three-hour boundary is also a Korean three-hour boundary.
CREATE FUNCTION public.enqueue_operator_digest() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_slot timestamptz:=date_bin(interval '3 hours',now(),'2000-01-01 00:00:00+00'::timestamptz); unread_count integer; added integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(724019231) THEN RETURN 0; END IF;
 DELETE FROM public.operator_digest_runs WHERE slot<now()-interval '30 days';
 UPDATE public.operator_digest_deliveries SET state='unknown' WHERE state='sending' AND claimed_at<now()-interval '5 minutes';
 SELECT count(*) INTO unread_count FROM public.operator_inquiries WHERE read_at IS NULL;
 INSERT INTO public.operator_digest_runs(slot,unread) VALUES(current_slot,unread_count) ON CONFLICT DO NOTHING;
 IF NOT FOUND OR unread_count=0 THEN RETURN 0; END IF;
 INSERT INTO public.operator_digest_deliveries(slot,device_id,user_id)
 SELECT current_slot,d.id,d.user_id FROM public.push_devices d JOIN public.operator_contact_preferences p ON p.user_id=d.user_id AND p.enabled
 WHERE d.active AND public.is_operator(d.user_id) AND public.notification_account_active(d.user_id);
 GET DIAGNOSTICS added=ROW_COUNT;
 RETURN added;
END; $$;
CREATE FUNCTION public.claim_operator_digest() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job record; dev public.push_devices; claim uuid:=gen_random_uuid(); amount integer;
BEGIN
 FOR job IN SELECT * FROM public.operator_digest_deliveries WHERE state='pending' AND next_attempt_at<=now() ORDER BY slot,id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  SELECT * INTO dev FROM public.push_devices WHERE id=job.device_id;
  IF job.slot+interval '3 hours'<=now() OR dev.id IS NULL OR NOT dev.active OR dev.user_id<>job.user_id OR NOT public.is_operator(job.user_id)
   OR NOT public.notification_account_active(job.user_id) OR NOT EXISTS(SELECT 1 FROM public.operator_contact_preferences WHERE user_id=job.user_id AND enabled) THEN
   UPDATE public.operator_digest_deliveries SET state='skipped' WHERE id=job.id; CONTINUE;
  END IF;
  SELECT unread INTO amount FROM public.operator_digest_runs WHERE slot=job.slot;
  UPDATE public.operator_digest_deliveries SET state='sending',token=claim,claimed_at=now(),attempts=attempts+1 WHERE id=job.id;
  RETURN jsonb_build_object('id',job.id,'token',claim,'endpoint',dev.endpoint,'keys',dev.keys,'unread',amount,'expires_at',job.slot+interval '3 hours');
 END LOOP;
 RETURN NULL;
END; $$;
CREATE FUNCTION public.finish_operator_digest(p_id uuid,p_token uuid,p_result text,p_code text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE device uuid;
BEGIN
 IF p_result IS NULL OR p_result NOT IN ('accepted','gone','failed','unknown','retry') THEN RAISE EXCEPTION 'invalid result'; END IF;
 UPDATE public.operator_digest_deliveries SET state=CASE WHEN p_result='accepted' THEN 'accepted' WHEN p_result='unknown' THEN 'unknown'
  WHEN p_result='retry' AND attempts<3 THEN 'pending' ELSE 'failed' END,code=p_code,next_attempt_at=now()+interval '1 minute'
 WHERE id=p_id AND token=p_token AND state='sending' RETURNING device_id INTO device;
 IF FOUND AND p_result='gone' THEN UPDATE public.push_devices SET active=false WHERE id=device; END IF;
END; $$;

REVOKE ALL ON FUNCTION public.submit_operator_inquiry(uuid,text,text),public.save_operator_post(uuid,text,text,text,text),public.delete_operator_draft(uuid),public.read_operator_inquiry(uuid),public.set_operator_contact_preference(boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.submit_operator_inquiry(uuid,text,text),public.save_operator_post(uuid,text,text,text,text),public.delete_operator_draft(uuid),public.read_operator_inquiry(uuid),public.set_operator_contact_preference(boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.enqueue_operator_digest(),public.claim_operator_digest(),public.finish_operator_digest(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_operator_digest(),public.claim_operator_digest(),public.finish_operator_digest(uuid,uuid,text,text) TO service_role;
COMMIT;
