-- Fresh isolated test database only. Includes the application's module/RLS baseline.
\set ON_ERROR_STOP on
\ir modules-bootstrap.sql
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF; END $$;
GRANT USAGE ON SCHEMA public,auth TO service_role;
\ir ../supabase/add_error_records.sql
\ir ../supabase/add_error_records.sql
BEGIN;
INSERT INTO public.profiles(id,name) VALUES ('a0000000-0000-4000-8000-000000000001','operator'), ('a0000000-0000-4000-8000-000000000002','member');
INSERT INTO public.system_operators(user_id) VALUES ('a0000000-0000-4000-8000-000000000001');
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; ref text := 'FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; BEGIN
 r:=jsonb_build_object('version',1,'event','application_error','reference',ref,'timestamp',now(),'source','action','category','temporary','severity','error','operation','saveReflection','message','fetch failed');
 IF NOT public.record_app_error(r) THEN RAISE EXCEPTION 'first write failed'; END IF;
 PERFORM public.record_app_error(r || '{"source":"server","operation":"request.render","route":"/app/reflection"}'::jsonb);
 PERFORM public.record_app_error(r || '{"source":"browser","operation":"forged","message":"forged"}'::jsonb,'a0000000-0000-4000-8000-000000000002');
 IF (SELECT count(*) FROM public.app_errors WHERE reference=ref)<>1 THEN RAISE EXCEPTION 'duplicate reference'; END IF;
 IF (SELECT record->>'operation' FROM public.app_errors WHERE reference=ref)<>'saveReflection' THEN RAISE EXCEPTION 'original operation replaced'; END IF;
 IF (SELECT record->>'message' FROM public.app_errors WHERE reference=ref)<>'fetch failed' THEN RAISE EXCEPTION 'browser overwrote server detail'; END IF;
 IF (SELECT record->>'route' FROM public.app_errors WHERE reference=ref)<>'/app/reflection' THEN RAISE EXCEPTION 'route enrichment lost'; END IF;
 IF (SELECT cardinality(sources) FROM public.app_errors WHERE reference=ref)<>3 THEN RAISE EXCEPTION 'layers not merged'; END IF;
 -- If the browser reaches the collector first, the later trusted record wins.
 r:=r || '{"reference":"FL-temporary-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","source":"browser","operation":"browser.action"}'::jsonb;
 PERFORM public.record_app_error(r,'a0000000-0000-4000-8000-000000000002');
 PERFORM public.record_app_error(r || '{"source":"action","operation":"saveReflection"}'::jsonb);
 IF (SELECT record->>'source' FROM public.app_errors WHERE reference=r->>'reference')<>'action' THEN RAISE EXCEPTION 'server failed to replace browser observation'; END IF;
END $$;

DO $$ DECLARE r jsonb; i integer; actor uuid := 'c0000000-0000-4000-8000-000000000001'; BEGIN
 r:=jsonb_build_object('version',1,'event','application_error','timestamp',now(),'source','browser','category','unexpected','severity','error','operation','browser.runtime');
 FOR i IN 1..60 LOOP
  IF NOT public.record_app_error(r || jsonb_build_object('reference','FL-unexpected-dddddddd-dddd-4ddd-8ddd-' || lpad(to_hex(i),12,'0')), actor) THEN RAISE EXCEPTION 'quota too low'; END IF;
 END LOOP;
 IF public.record_app_error(r || '{"reference":"FL-unexpected-eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"}'::jsonb,actor) THEN RAISE EXCEPTION 'client quota bypass'; END IF;
 -- Retransmission of an existing record must still be accepted at the quota boundary.
 IF NOT public.record_app_error(r || '{"reference":"FL-unexpected-dddddddd-dddd-4ddd-8ddd-000000000001"}'::jsonb,actor) THEN RAISE EXCEPTION 'retransmission rejected'; END IF;
END $$;

RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.record_app_error(jsonb,uuid)','execute') THEN RAISE EXCEPTION 'member can forge server records'; END IF;
 IF has_function_privilege('anon','public.record_app_error(jsonb,uuid)','execute') THEN RAISE EXCEPTION 'anonymous can insert'; END IF;
 IF has_function_privilege('authenticated','public.prune_app_errors()','execute') THEN RAISE EXCEPTION 'member can delete'; END IF;
 IF has_table_privilege('authenticated','public.app_errors','insert') THEN RAISE EXCEPTION 'direct insert granted'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.app_errors) THEN RAISE EXCEPTION 'member can read errors'; END IF; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.app_errors) THEN RAISE EXCEPTION 'operator cannot read errors'; END IF; END $$;
RESET ROLE;
INSERT INTO public.app_errors(reference,occurred_at,record,sources) VALUES('old',now()-interval '31 days','{}','{server}');
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.prune_app_errors()<>1 THEN RAISE EXCEPTION 'retention failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_errors) THEN RAISE EXCEPTION 'retention removed recent data'; END IF;
END $$;
ROLLBACK;
