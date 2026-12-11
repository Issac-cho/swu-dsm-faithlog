-- Run after tests/maintenance.sql in the same disposable database.
\set ON_ERROR_STOP on
CREATE TABLE public.profiles(id uuid PRIMARY KEY);
INSERT INTO public.profiles SELECT id FROM auth.users;
CREATE FUNCTION public.is_operator(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.system_operators WHERE user_id=uid);
$$;
\ir ../supabase/add_usage_analytics.sql
CREATE TEMP TABLE install_boundary AS SELECT clock_timestamp() AS t;
SELECT public.set_maintenance_mode('locked');
\ir ../supabase/add_maintenance_analytics.sql
DO $$ BEGIN
  ASSERT (SELECT count(*)=1 FROM public.maintenance_analytics_periods WHERE source='automatic' AND ended_at IS NULL), 'install missing open window';
  ASSERT (SELECT started_at >= t AND reason LIKE '%설치%' FROM public.maintenance_analytics_periods CROSS JOIN install_boundary WHERE source='automatic'), 'installation inferred past start';
END $$;
CREATE TEMP TABLE saved_start AS SELECT started_at FROM public.maintenance_analytics_periods WHERE source='automatic';
\ir ../supabase/add_maintenance_analytics.sql
DO $$ BEGIN
  ASSERT (SELECT count(*)=1 FROM public.maintenance_analytics_periods WHERE source='automatic'), 'reinstall duplicated open';
  ASSERT (SELECT p.started_at=s.started_at FROM public.maintenance_analytics_periods p CROSS JOIN saved_start s WHERE source='automatic'), 'reinstall moved start';
END $$;
SELECT public.set_maintenance_mode('off');
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM public.maintenance_analytics_periods WHERE ended_at IS NULL); END $$;
SELECT 'PASS first installation during locked mode preserves true installation boundary' AS result;
