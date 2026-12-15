\set ON_ERROR_STOP on
-- Fresh disposable local database only. No production data or credentials.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF; END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
CREATE TABLE public.profiles(id uuid PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE,name text);
CREATE TABLE public.communities(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL);
CREATE TABLE public.community_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE,user_id uuid REFERENCES public.profiles ON DELETE CASCADE,role text,created_at timestamptz DEFAULT now());
CREATE TABLE public.system_operators(user_id uuid PRIMARY KEY REFERENCES public.profiles ON DELETE CASCADE);
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.system_operators WHERE user_id=uid) $$;
CREATE TABLE public.cells(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE,name text);
ALTER TABLE public.community_memberships ADD COLUMN cell_id uuid REFERENCES public.cells ON DELETE SET NULL;
CREATE TABLE public.checklist_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE,user_id uuid REFERENCES public.profiles ON DELETE CASCADE,name text,is_active boolean DEFAULT true,deleted_at timestamptz,updated_at timestamptz);
CREATE TABLE public.checklist_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),checklist_item_id uuid REFERENCES public.checklist_items ON DELETE CASCADE,user_id uuid REFERENCES public.profiles ON DELETE CASCADE,completed boolean,memo text);
CREATE TABLE public.prayer_campaigns(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE);
CREATE TABLE public.prayer_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),campaign_id uuid REFERENCES public.prayer_campaigns ON DELETE CASCADE,user_id uuid REFERENCES public.profiles ON DELETE CASCADE);
CREATE TABLE public.talent_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE,user_id uuid REFERENCES public.profiles ON DELETE CASCADE,deleted_at timestamptz);
CREATE TABLE public.weekly_reflections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE,user_id uuid REFERENCES public.profiles ON DELETE CASCADE,deleted_at timestamptz);
CREATE TABLE public.shepherd_relationships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE,shepherd_id uuid REFERENCES public.profiles ON DELETE CASCADE,sheep_id uuid REFERENCES public.profiles ON DELETE CASCADE);
-- Same leave cleanup operations as add_community_modules.sql; closure guards must allow only this archival.
CREATE FUNCTION public.handle_community_leave() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF OLD.user_id=auth.uid() THEN
  UPDATE public.checklist_items SET deleted_at=now(),is_active=false WHERE community_id=OLD.community_id AND user_id=OLD.user_id AND deleted_at IS NULL;
  UPDATE public.talent_transactions SET deleted_at=now() WHERE community_id=OLD.community_id AND user_id=OLD.user_id AND deleted_at IS NULL;
  UPDATE public.weekly_reflections SET deleted_at=now() WHERE community_id=OLD.community_id AND user_id=OLD.user_id AND deleted_at IS NULL;
 END IF;
 DELETE FROM public.shepherd_relationships WHERE community_id=OLD.community_id AND (shepherd_id=OLD.user_id OR sheep_id=OLD.user_id);
 RETURN OLD;
END $$;
CREATE TRIGGER on_membership_deleted AFTER DELETE ON public.community_memberships FOR EACH ROW EXECUTE FUNCTION public.handle_community_leave();
CREATE TABLE public.notification_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE);
CREATE TABLE public.notification_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE);
CREATE TABLE public.engagement_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities ON DELETE CASCADE);
CREATE TABLE public.notification_rounds(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),schedule_id uuid REFERENCES public.notification_schedules ON DELETE CASCADE,item_id uuid REFERENCES public.notification_items ON DELETE CASCADE,engagement_id uuid REFERENCES public.engagement_events ON DELETE CASCADE,scheduled_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE public.notification_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),round_id uuid REFERENCES public.notification_rounds ON DELETE CASCADE,state text DEFAULT 'pending',error_code text,claim_token uuid);
CREATE TABLE public.non_fk_data(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid,body text);
CREATE SCHEMA storage;
CREATE TABLE storage.objects(name text);
CREATE FUNCTION public.community_module_enabled(p_community_id uuid,p_module text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.prayer_notification_eligible(p_schedule uuid,p_user uuid,p_date date) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.notification_item_eligible(p_id uuid,p_user uuid,p_due timestamptz) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.claim_notification_type(p_kind text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.notification_deliveries; BEGIN
 SELECT * INTO d FROM public.notification_deliveries WHERE state='pending' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.notification_deliveries SET state='sending',claim_token=gen_random_uuid() WHERE id=d.id RETURNING * INTO d;
 RETURN jsonb_build_object('id',d.id,'token',d.claim_token);
END $$;
CREATE FUNCTION public.finish_notification_delivery(p_id uuid,p_token uuid,p_result text,p_code text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ UPDATE public.notification_deliveries SET state=p_result,error_code=p_code WHERE id=p_id AND claim_token=p_token $$;
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.tablename);
  EXECUTE format('GRANT ALL ON public.%I TO authenticated,service_role',t.tablename);
  EXECUTE format('CREATE POLICY fixture_access ON public.%I FOR ALL USING(true) WITH CHECK(true)',t.tablename);
 END LOOP;
END $$;
\ir ../supabase/add_maintenance_mode.sql
\ir ../supabase/add_community_closures.sql
-- The scheduler is simulated in this isolated fixture, not installed on the local OS.
UPDATE public.community_closure_runtime SET ready=true;
CREATE FUNCTION public.closure_test_write(p_item uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ UPDATE public.checklist_items SET name='rpc changed' WHERE id=p_item $$;

CREATE OR REPLACE FUNCTION public.closure_worker_ready() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT ready FROM public.community_closure_runtime WHERE id $$;
