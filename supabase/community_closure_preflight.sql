-- Read-only inventory. Run as database owner before installing the closure migration.
BEGIN READ ONLY;
SELECT to_regprocedure('public.create_community_with_admin(uuid,text)') AS atomic_creation,
 to_regprocedure('public.community_module_enabled(uuid,text)') AS modules,
 to_regprocedure('public.prayer_notification_eligible(uuid,uuid,date)') AS prayer_delivery,
 to_regprocedure('public.notification_item_eligible(uuid,uuid,timestamptz)') AS item_delivery,
 to_regprocedure('public.claim_notification_type(text)') AS delivery_claim,
 to_regprocedure('public.install_maintenance_guards()') AS maintenance_guard;
SELECT extname,extversion FROM pg_extension WHERE extname='pg_cron';
WITH RECURSIVE scoped(oid) AS (
 SELECT 'public.communities'::regclass::oid UNION
 SELECT k.conrelid FROM pg_constraint k JOIN scoped s ON k.confrelid=s.oid WHERE k.contype='f'
)
SELECT c.oid::regclass AS table_name,k.conname,pg_get_constraintdef(k.oid) AS foreign_key
FROM scoped s JOIN pg_class c ON c.oid=s.oid LEFT JOIN pg_constraint k ON k.conrelid=s.oid AND k.contype='f'
ORDER BY c.oid::regclass::text,k.conname;
-- These tables will require explicit scope deletion instead of relying on a root FK cascade.
SELECT a.attrelid::regclass AS direct_scope_without_root_fk FROM pg_attribute a
JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND a.attname='community_id' AND NOT a.attisdropped AND c.relkind='r'
AND NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid=a.attrelid AND k.contype='f'
 AND a.attnum=ANY(k.conkey) AND k.confrelid='public.communities'::regclass);
ROLLBACK;
