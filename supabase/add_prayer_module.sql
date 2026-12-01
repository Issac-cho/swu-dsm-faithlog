-- Apply after add_community_modules.sql. No existing records are deleted.
BEGIN;
ALTER TABLE public.community_modules DROP CONSTRAINT IF EXISTS community_modules_enabled_modules_check;
ALTER TABLE public.community_modules ADD CONSTRAINT community_modules_enabled_modules_check
 CHECK (enabled_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer']::text[]);
ALTER TABLE public.community_modules ADD CONSTRAINT prayer_requires_checklist
 CHECK (NOT ('prayer' = ANY(enabled_modules)) OR 'checklist' = ANY(enabled_modules));
CREATE OR REPLACE FUNCTION public.set_community_modules(p_community_id uuid, p_modules text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text[];
BEGIN
  IF NOT public.module_community_admin(p_community_id) THEN RAISE EXCEPTION '관리자 권한이 없습니다.'; END IF;
  IF p_modules IS NULL OR array_position(p_modules,NULL) IS NOT NULL
    OR NOT (p_modules <@ ARRAY['checklist','reflection','talent','cell','shepherd','directory','prayer']::text[])
    OR cardinality(p_modules) <> (SELECT count(DISTINCT x) FROM unnest(p_modules) x)
    OR (('talent' = ANY(p_modules) OR 'prayer' = ANY(p_modules)) AND NOT ('checklist' = ANY(p_modules))) THEN
    RAISE EXCEPTION '유효하지 않은 기능 조합입니다.';
  END IF;
  -- Same community lock as checklist writes, reward claims, and membership initialization.
  PERFORM 1 FROM public.communities WHERE id = p_community_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '공동체를 찾을 수 없습니다.'; END IF;
  SELECT enabled_modules INTO previous FROM public.community_modules WHERE community_id = p_community_id;
  previous := COALESCE(previous,'{}');
  INSERT INTO public.community_modules(community_id,enabled_modules,talent_enabled_at)
  VALUES (p_community_id,p_modules,CASE WHEN 'talent' = ANY(p_modules) THEN now() END)
  ON CONFLICT (community_id) DO UPDATE SET enabled_modules = EXCLUDED.enabled_modules,
    talent_enabled_at = CASE WHEN 'talent' = ANY(p_modules) AND NOT ('talent' = ANY(previous))
      THEN now() ELSE public.community_modules.talent_enabled_at END, updated_at = now();
  IF 'checklist' = ANY(p_modules) AND NOT ('checklist' = ANY(previous)) THEN
    PERFORM public.seed_module_checklist(p_community_id);
  END IF;
  IF 'talent' = ANY(p_modules) AND NOT ('talent' = ANY(previous)) THEN
    PERFORM public.seed_module_talent(p_community_id);
  END IF;
END;
$$;


CREATE TABLE public.prayer_campaigns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
 start_date date NOT NULL, end_date date NOT NULL,
 target_minutes integer NOT NULL CHECK (target_minutes > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (end_date >= start_date)
);
CREATE INDEX ON public.prayer_campaigns(community_id, created_at DESC);
CREATE TABLE public.prayer_records (
 campaign_id uuid NOT NULL REFERENCES public.prayer_campaigns(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 record_date date NOT NULL,
 minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
 PRIMARY KEY(campaign_id,user_id,record_date)
);
ALTER TABLE public.prayer_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY prayer_campaign_read ON public.prayer_campaigns FOR SELECT TO authenticated
 USING (public.module_community_member(community_id) AND public.community_module_enabled(community_id,'prayer'));
CREATE POLICY prayer_record_read ON public.prayer_records FOR SELECT TO authenticated
 USING (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.prayer_campaigns c WHERE c.id = campaign_id));
REVOKE ALL ON public.prayer_campaigns, public.prayer_records FROM anon, authenticated;
GRANT SELECT ON public.prayer_campaigns, public.prayer_records TO authenticated;

CREATE FUNCTION public.save_prayer_campaign(p_community_id uuid, p_start date, p_end date, p_target integer, p_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM 1 FROM public.communities WHERE id = p_community_id FOR UPDATE;
 IF NOT public.module_community_admin(p_community_id) OR NOT public.community_module_enabled(p_community_id,'prayer') THEN
  RAISE EXCEPTION '관리자 권한 또는 모듈 설정을 확인해주세요.';
 END IF;
 IF p_start IS NULL OR p_end IS NULL OR p_end < p_start OR p_target IS NULL OR p_target <= 0 THEN
  RAISE EXCEPTION '기간과 목표 시간을 확인해주세요.';
 END IF;
 IF EXISTS (SELECT 1 FROM public.prayer_campaigns WHERE community_id = p_community_id
   AND (p_id IS NULL OR id <> p_id) AND start_date <= p_end AND end_date >= p_start) THEN
  RAISE EXCEPTION '다른 일천번제 기간과 겹칠 수 없습니다.';
 END IF;
 IF p_id IS NULL THEN
  INSERT INTO public.prayer_campaigns(community_id,start_date,end_date,target_minutes) VALUES(p_community_id,p_start,p_end,p_target);
 ELSE
  IF EXISTS (SELECT 1 FROM public.prayer_records WHERE campaign_id = p_id AND record_date NOT BETWEEN p_start AND p_end) THEN
   RAISE EXCEPTION '기록이 있는 날짜를 기간에서 제외할 수 없습니다.';
  END IF;
  UPDATE public.prayer_campaigns SET start_date=p_start,end_date=p_end,target_minutes=p_target WHERE id=p_id AND community_id=p_community_id;
  IF NOT FOUND THEN RAISE EXCEPTION '일천번제를 찾을 수 없습니다.'; END IF;
 END IF;
END; $$;

CREATE FUNCTION public.save_prayer_record(p_campaign uuid, p_date date, p_minutes integer, p_completed boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.prayer_campaigns; item uuid; current_reward integer;
BEGIN
 SELECT * INTO c FROM public.prayer_campaigns WHERE id=p_campaign;
 IF NOT FOUND THEN RAISE EXCEPTION '일천번제를 찾을 수 없습니다.'; END IF;
 PERFORM 1 FROM public.communities WHERE id=c.community_id FOR SHARE;
 SELECT * INTO c FROM public.prayer_campaigns WHERE id=p_campaign FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM public.community_memberships WHERE community_id=c.community_id AND user_id=auth.uid())
  OR NOT public.community_module_enabled(c.community_id,'prayer') OR NOT public.community_module_enabled(c.community_id,'checklist') THEN
  RAISE EXCEPTION '기도 기록 접근 권한이 없습니다.';
 END IF;
 IF p_date IS NULL OR p_date NOT BETWEEN c.start_date AND c.end_date OR p_date > (now() AT TIME ZONE 'Asia/Seoul')::date
  OR p_minutes IS NULL OR p_minutes NOT BETWEEN 0 AND 1440 OR p_completed IS NULL THEN
  RAISE EXCEPTION '날짜와 기도 시간(하루 최대 24시간)을 확인해주세요.';
 END IF;
 SELECT id INTO item FROM public.checklist_items WHERE community_id=c.community_id AND user_id=auth.uid()
  AND type='SYSTEM' AND name='기도' AND is_active AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
 IF item IS NULL THEN RAISE EXCEPTION '시스템 기도 항목을 찾을 수 없습니다.'; END IF;
 IF p_date >= (now() AT TIME ZONE 'Asia/Seoul')::date - 6 THEN
  PERFORM public.toggle_checklist_record(item,p_date,p_completed);
 ELSE
  -- Historical prayer edits never grant new talent rewards.
  INSERT INTO public.checklist_records(user_id,checklist_item_id,record_date,completed,updated_at)
   VALUES(auth.uid(),item,p_date,p_completed,now())
   ON CONFLICT(user_id,checklist_item_id,record_date) DO UPDATE SET completed=EXCLUDED.completed,updated_at=now(),deleted_at=NULL;
  IF NOT p_completed THEN
   SELECT COALESCE(sum(t.amount),0) INTO current_reward FROM public.talent_transactions t
    JOIN public.checklist_records r ON r.id=t.checklist_record_id
    WHERE r.user_id=auth.uid() AND r.checklist_item_id=item AND r.record_date=p_date AND t.deleted_at IS NULL;
   IF current_reward > 0 THEN
    INSERT INTO public.talent_transactions(user_id,community_id,checklist_record_id,amount,reason)
     SELECT auth.uid(),c.community_id,id,-current_reward,'CHECKLIST_UNCOMPLETED' FROM public.checklist_records
      WHERE user_id=auth.uid() AND checklist_item_id=item AND record_date=p_date;
   END IF;
  END IF;
 END IF;
 UPDATE public.checklist_records SET deleted_at=NULL WHERE user_id=auth.uid() AND checklist_item_id=item AND record_date=p_date AND deleted_at IS NOT NULL;
 IF p_completed AND p_minutes > 0 THEN
  INSERT INTO public.prayer_records VALUES(p_campaign,auth.uid(),p_date,p_minutes)
   ON CONFLICT(campaign_id,user_id,record_date) DO UPDATE SET minutes=EXCLUDED.minutes;
 ELSE
  DELETE FROM public.prayer_records WHERE campaign_id=p_campaign AND user_id=auth.uid() AND record_date=p_date;
 END IF;
END; $$;

-- Keep time records consistent when the existing checklist action unchecks prayer.
CREATE FUNCTION public.sync_prayer_uncheck() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT NEW.completed OR NEW.deleted_at IS NOT NULL THEN
  DELETE FROM public.prayer_records r USING public.prayer_campaigns c, public.checklist_items i
   WHERE r.campaign_id=c.id AND i.id=NEW.checklist_item_id AND i.type='SYSTEM' AND i.name='기도'
    AND c.community_id=i.community_id AND r.user_id=NEW.user_id AND r.record_date=NEW.record_date;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sync_prayer_uncheck AFTER INSERT OR UPDATE ON public.checklist_records
 FOR EACH ROW EXECUTE FUNCTION public.sync_prayer_uncheck();

CREATE FUNCTION public.prayer_summary(p_campaign uuid,p_start date,p_end date)
RETURNS TABLE(personal_minutes bigint,community_minutes bigint,range_minutes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.prayer_campaigns;
BEGIN
 SELECT * INTO c FROM public.prayer_campaigns WHERE id=p_campaign;
 IF NOT FOUND OR NOT public.module_community_member(c.community_id) OR NOT public.community_module_enabled(c.community_id,'prayer') THEN
  RAISE EXCEPTION '조회 권한이 없습니다.';
 END IF;
 IF p_start IS NULL OR p_end IS NULL OR p_start > p_end OR p_start < c.start_date OR p_end > c.end_date THEN
  RAISE EXCEPTION '조회 기간을 확인해주세요.';
 END IF;
 RETURN QUERY SELECT COALESCE(sum(r.minutes) FILTER(WHERE r.user_id=auth.uid()),0),COALESCE(sum(r.minutes),0),
  COALESCE(sum(r.minutes) FILTER(WHERE r.record_date BETWEEN p_start AND p_end),0)
  FROM public.prayer_records r WHERE r.campaign_id=p_campaign AND r.record_date BETWEEN c.start_date AND c.end_date;
END; $$;
REVOKE ALL ON FUNCTION public.save_prayer_campaign(uuid,date,date,integer,uuid), public.save_prayer_record(uuid,date,integer,boolean), public.prayer_summary(uuid,date,date), public.sync_prayer_uncheck() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.sync_prayer_uncheck() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.save_prayer_campaign(uuid,date,date,integer,uuid), public.save_prayer_record(uuid,date,integer,boolean), public.prayer_summary(uuid,date,date) TO authenticated;
COMMIT;
