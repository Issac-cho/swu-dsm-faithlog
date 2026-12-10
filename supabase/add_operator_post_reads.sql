-- Apply after add_operator_contact.sql. Safe to reapply; existing published posts start unread.
BEGIN;
CREATE TABLE IF NOT EXISTS public.operator_post_reads (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 post_id uuid NOT NULL REFERENCES public.operator_posts(id) ON DELETE CASCADE,
 read_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,post_id)
);
ALTER TABLE public.operator_post_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operator_post_reads FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.operator_post_reads TO authenticated;
GRANT ALL ON public.operator_post_reads TO service_role;
DROP POLICY IF EXISTS own_post_reads ON public.operator_post_reads;
CREATE POLICY own_post_reads ON public.operator_post_reads FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.operator_post_unread_status() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); result jsonb;
BEGIN
 IF uid IS NULL OR NOT public.notification_account_active(uid) THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 -- IDs only (no content), shared by badge and loaded rows. Paginated list length is never the total.
 SELECT jsonb_build_object('userId',uid,'count',count(*),'unreadIds',coalesce(jsonb_agg(p.id ORDER BY p.id),'[]'::jsonb)) INTO result
 FROM public.operator_posts p WHERE p.state='published'
 AND NOT EXISTS(SELECT 1 FROM public.operator_post_reads r WHERE r.user_id=uid AND r.post_id=p.id);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.mark_operator_post_read(p_post uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid();
BEGIN
 IF uid IS NULL OR NOT public.notification_account_active(uid) THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
 -- Serialize with hide/delete so a formerly visible ID cannot acknowledge a hidden post.
 PERFORM 1 FROM public.operator_posts WHERE id=p_post AND state='published' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION '현재 볼 수 없는 공지입니다.'; END IF;
 INSERT INTO public.operator_post_reads(user_id,post_id) VALUES(uid,p_post) ON CONFLICT(user_id,post_id) DO NOTHING;
 RETURN public.operator_post_unread_status();
END $$;
REVOKE ALL ON FUNCTION public.operator_post_unread_status(),public.mark_operator_post_read(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.operator_post_unread_status(),public.mark_operator_post_read(uuid) TO authenticated;
COMMIT;
