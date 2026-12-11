-- Run as the database owner in SQL Editor. This does not activate maintenance.
BEGIN;
CREATE TABLE IF NOT EXISTS public.maintenance_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off','locked','verify'))
);
INSERT INTO public.maintenance_state(id) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE public.maintenance_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maintenance_state FROM PUBLIC, anon, authenticated, service_role;

-- Admission only: these accounts keep their existing community permissions and RLS.
CREATE TABLE IF NOT EXISTS public.maintenance_test_accounts (
  slot smallint PRIMARY KEY CHECK (slot BETWEEN 1 AND 2),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE public.maintenance_test_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maintenance_test_accounts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.maintenance_operator(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS(SELECT 1 FROM public.system_operators o JOIN auth.users u ON u.id=o.user_id
    WHERE o.user_id=p_user AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until < now()));
$$;
REVOKE ALL ON FUNCTION public.maintenance_operator(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.maintenance_verifier(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.maintenance_operator(p_user) OR EXISTS(
    SELECT 1 FROM public.maintenance_test_accounts t JOIN auth.users u ON u.id=t.user_id
    WHERE t.user_id=p_user AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until < now())
  );
$$;
REVOKE ALL ON FUNCTION public.maintenance_verifier(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.maintenance_access() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('mode',s.mode,'user_id',auth.uid(),'operator',public.maintenance_operator(auth.uid()),
    'verifier',public.maintenance_verifier(auth.uid()))
  FROM public.maintenance_state s WHERE id;
$$;
REVOKE ALL ON FUNCTION public.maintenance_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.maintenance_access() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_maintenance_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_mode text; actor uuid; claims jsonb; headers jsonb;
BEGIN
  -- A mode transition waits for transactions already writing; new writes read the committed mode.
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(782160431);
  SELECT mode INTO current_mode FROM public.maintenance_state WHERE id;
  IF current_mode = 'off' THEN RETURN NULL; END IF;
  IF current_mode = 'verify' THEN
    actor := auth.uid();
    claims := coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
    IF claims->>'role' = 'service_role' THEN
      headers := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
      BEGIN actor := (headers->>'x-maintenance-operator')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN actor := NULL; END;
    END IF;
    IF public.maintenance_verifier(actor) THEN RETURN NULL; END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='서비스 점검 중입니다. 잠시 후 다시 이용해주세요.';
END;
$$;
REVOKE ALL ON FUNCTION public.guard_maintenance_write() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.install_maintenance_guards() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname NOT IN ('maintenance_state','maintenance_test_accounts','maintenance_analytics_periods')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS maintenance_write_guard ON public.%I',t.relname);
    EXECUTE format('CREATE TRIGGER maintenance_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.guard_maintenance_write()',t.relname);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.install_maintenance_guards() FROM PUBLIC, anon, authenticated, service_role;
SELECT public.install_maintenance_guards();

CREATE OR REPLACE FUNCTION public.set_maintenance_mode(p_mode text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('off','locked','verify') THEN RAISE EXCEPTION 'Invalid maintenance mode'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(782160431);
  UPDATE public.maintenance_state SET mode=p_mode WHERE id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_maintenance_mode(text) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
