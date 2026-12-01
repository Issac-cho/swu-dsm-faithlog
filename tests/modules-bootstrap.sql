-- Isolated local test database ONLY. Does not connect to the production database.
\set ON_ERROR_STOP on
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text,avatar_icon text);
CREATE TABLE public.communities(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,talent_start_date date);
CREATE TABLE public.community_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities,
  user_id uuid REFERENCES public.profiles,cell_id uuid,role text DEFAULT 'member',created_at timestamptz DEFAULT now());
CREATE TABLE public.cells(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid REFERENCES public.communities,name text);
ALTER TABLE public.community_memberships ADD FOREIGN KEY(cell_id) REFERENCES public.cells ON DELETE SET NULL;
CREATE TABLE public.system_operators(user_id uuid REFERENCES public.profiles);
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.system_operators WHERE user_id = uid);
$$;
CREATE TABLE public.checklist_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,community_id uuid,name text,type text,
  sort_order integer,is_active boolean DEFAULT true,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),deleted_at timestamptz);
CREATE TABLE public.checklist_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,checklist_item_id uuid REFERENCES public.checklist_items,
  record_date date,completed boolean,memo text,updated_at timestamptz DEFAULT now(),deleted_at timestamptz,UNIQUE(user_id,checklist_item_id,record_date));
CREATE TABLE public.weekly_reflections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,community_id uuid,week_start_date date,
  commitment text,review text,deleted_at timestamptz,updated_at timestamptz DEFAULT now(),UNIQUE(user_id,community_id,week_start_date));
CREATE TABLE public.talent_policies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),community_id uuid,checklist_name text,talent_amount integer,
  is_bonus boolean DEFAULT false,bonus_start_date date,bonus_end_date date,claim_deadline timestamptz,bonus_title text,created_at timestamptz DEFAULT now());
CREATE TABLE public.talent_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,community_id uuid,checklist_record_id uuid,
  amount integer,reason text,metadata jsonb,deleted_at timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.shepherd_relationships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shepherd_id uuid,sheep_id uuid,UNIQUE(shepherd_id,sheep_id));
-- Existing permissive policies intentionally allow everything, so tests catch module bypasses.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','communities','community_memberships','cells','system_operators','checklist_items','checklist_records',
    'weekly_reflections','talent_policies','talent_transactions','shepherd_relationships'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY baseline ON public.%I FOR ALL USING (true) WITH CHECK (true)',t);
    EXECUTE format('GRANT ALL ON public.%I TO authenticated,anon',t);
  END LOOP;
END $$;
-- Existing community before migration must keep all modules.
INSERT INTO public.communities(id,name) VALUES ('00000000-0000-0000-0000-000000000001','existing');
\ir ../supabase/add_community_modules.sql
CREATE TRIGGER on_community_member_created AFTER INSERT ON public.community_memberships
FOR EACH ROW EXECUTE FUNCTION public.handle_new_community_member();
CREATE TRIGGER on_community_created AFTER INSERT ON public.communities
FOR EACH ROW EXECUTE FUNCTION public.handle_new_community_policies();
