DROP TABLE IF EXISTS "rate_limits";
ALTER TABLE "review_verifications" DROP COLUMN IF EXISTS "email_encrypted";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261219160000_m2_verification';
