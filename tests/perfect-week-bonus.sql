-- Run with psql -v ON_ERROR_STOP=1 -f tests/perfect-week-bonus.sql against an empty disposable database.
-- Run only in an empty, disposable PostgreSQL database.
CREATE SCHEMA auth;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
'SELECT NULLIF(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE public.communities(id uuid PRIMARY KEY, talent_start_date date);
CREATE TABLE public.community_memberships(
  user_id uuid, community_id uuid, created_at timestamptz DEFAULT now()
);
CREATE TABLE public.checklist_items(
  id uuid PRIMARY KEY, user_id uuid, community_id uuid, type text,
  created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, is_active boolean
);
CREATE TABLE public.checklist_records(
  user_id uuid, checklist_item_id uuid, record_date date, completed boolean, deleted_at timestamptz
);
CREATE TABLE public.talent_policies(
  community_id uuid, checklist_name text, talent_amount integer, is_bonus boolean,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.talent_transactions(
  user_id uuid, community_id uuid, amount integer, reason text, metadata jsonb, deleted_at timestamptz
);
ALTER TABLE public.talent_transactions ENABLE ROW LEVEL SECURITY;

\ir ../supabase/fix_perfect_week_bonus_claim.sql
-- Regression assertions for fix_perfect_week_bonus_claim.sql.
-- Requires the disposable fixture tables, never run against the production database.
DO $$
DECLARE
  u uuid := '00000000-0000-0000-0000-000000000001';
  c uuid := '00000000-0000-0000-0000-000000000002';
  i uuid := '00000000-0000-0000-0000-000000000003';
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  week date;
  rejected boolean;
BEGIN
  week := today - extract(dow FROM today)::integer - 7;
  INSERT INTO public.communities VALUES (c, NULL);
  INSERT INTO public.community_memberships(user_id, community_id) VALUES (u, c);
  INSERT INTO public.checklist_items VALUES (i, u, c, 'SYSTEM',
    week::timestamp AT TIME ZONE 'Asia/Seoul', now(), NULL, true);
  INSERT INTO public.talent_policies(community_id, checklist_name, talent_amount, is_bonus)
    VALUES (c, 'PERFECT_WEEK_BONUS', 0, false);

  rejected := false;
  BEGIN PERFORM public.claim_perfect_week_bonus(week);
  EXCEPTION WHEN raise_exception THEN rejected := true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Anonymous claim was accepted'; END IF;

  PERFORM set_config('request.jwt.claim.sub', u::text, true);
  rejected := false;
  BEGIN PERFORM public.claim_perfect_week_bonus(week);
  EXCEPTION WHEN raise_exception THEN rejected := true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Incomplete week was accepted'; END IF;

  INSERT INTO public.checklist_records
    SELECT u, i, week + day, true, NULL FROM generate_series(0, 6) day;
  PERFORM public.claim_perfect_week_bonus(week);
  PERFORM public.claim_perfect_week_bonus(week);
  IF (SELECT count(*) FROM public.talent_transactions) <> 1 THEN
    RAISE EXCEPTION 'Retry generated a duplicate bonus';
  END IF;
  IF (SELECT amount FROM public.talent_transactions LIMIT 1) <> 0 THEN
    RAISE EXCEPTION 'Zero reward policy was ignored';
  END IF;

  rejected := false;
  BEGIN PERFORM public.claim_perfect_week_bonus(week + 1);
  EXCEPTION WHEN raise_exception THEN rejected := true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Non-Sunday week was accepted'; END IF;

  UPDATE public.communities SET talent_start_date = week + 3;
  rejected := false;
  BEGIN PERFORM public.claim_perfect_week_bonus(week);
  EXCEPTION WHEN raise_exception THEN rejected := true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Pre-reset week was accepted'; END IF;
END;
$$;

-- The application role cannot write arbitrary rewards, but can claim through the RPC.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.claim_perfect_week_bonus(date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous RPC access granted';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.claim_perfect_week_bonus(date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Authenticated RPC access missing';
  END IF;
  IF has_table_privilege('authenticated', 'public.talent_transactions', 'INSERT') THEN
    RAISE EXCEPTION 'Arbitrary reward insertion granted';
  END IF;
  RAISE NOTICE 'Bonus regression checks passed';
END;
$$;
