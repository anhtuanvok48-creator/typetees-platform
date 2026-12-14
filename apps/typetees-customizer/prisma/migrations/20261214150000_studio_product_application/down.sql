-- Rollback of 20261214150000_studio_product_application. NOT applied by
-- `prisma migrate deploy` (Prisma only runs migration.sql). To roll back by
-- hand, after a backup:
--   npx prisma db execute --file prisma/migrations/20261214150000_studio_product_application/down.sql --schema prisma/schema.prisma
-- Drops only the two tables this migration added (their rows, i.e. Studio
-- application history, are lost: export them first). Existing tables and rows
-- are untouched. Also removes the migration's _prisma_migrations row so a later
-- `prisma migrate deploy` applies it again.

DROP TRIGGER IF EXISTS "ProductApplication_guard_delete" ON "ProductApplication";
DROP TRIGGER IF EXISTS "ApplicationEvent_append_only" ON "ApplicationEvent";
DROP FUNCTION IF EXISTS "studio_guard_application_delete"();
DROP FUNCTION IF EXISTS "studio_guard_application_event"();
DROP TABLE IF EXISTS "ApplicationEvent";
DROP TABLE IF EXISTS "ProductApplication";

DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261214150000_studio_product_application';
  END IF;
END
$$;
