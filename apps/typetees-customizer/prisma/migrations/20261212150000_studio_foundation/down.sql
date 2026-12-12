-- Rollback of 20261212150000_studio_foundation. NOT applied by `prisma migrate
-- deploy` (Prisma only runs migration.sql). To roll back by hand, after a backup:
--   npx prisma db execute --file prisma/migrations/20261212150000_studio_foundation/down.sql --schema prisma/schema.prisma
-- It also removes the migration's row from _prisma_migrations (at the end), so
-- a later `prisma migrate deploy` applies it again. (`prisma migrate resolve
-- --rolled-back` only works for failed migrations, not applied ones.)
-- Drops only what the migration added; existing tables and their rows are kept.
-- Studio rows and snapshot links are lost, so export them first if needed.

DROP TRIGGER IF EXISTS "Design_guard_ordered" ON "Design";
DROP TRIGGER IF EXISTS "TemplateSnapshot_immutable" ON "TemplateSnapshot";
DROP TRIGGER IF EXISTS "CustomizationZone_guard_locked" ON "CustomizationZone";
DROP TRIGGER IF EXISTS "ArtworkLayer_guard_locked" ON "ArtworkLayer";
DROP TRIGGER IF EXISTS "MockupViewAsset_guard_locked" ON "MockupViewAsset";
DROP TRIGGER IF EXISTS "MockupTemplateView_guard_locked" ON "MockupTemplateView";
DROP TRIGGER IF EXISTS "ProductionTemplate_guard_locked" ON "ProductionTemplate";
DROP TRIGGER IF EXISTS "ProductBaseVariant_guard_locked" ON "ProductBaseVariant";
DROP TRIGGER IF EXISTS "CustomizationProfile_guard_locked" ON "CustomizationProfile";
DROP TRIGGER IF EXISTS "ArtworkVersion_guard_locked" ON "ArtworkVersion";
DROP TRIGGER IF EXISTS "MockupTemplate_guard_locked" ON "MockupTemplate";
DROP TRIGGER IF EXISTS "ProductBase_guard_locked" ON "ProductBase";
DROP FUNCTION IF EXISTS "design_guard_ordered"();
DROP FUNCTION IF EXISTS "studio_guard_snapshot"();
DROP FUNCTION IF EXISTS "studio_guard_view_asset"();
DROP FUNCTION IF EXISTS "studio_guard_locked_child"();
DROP FUNCTION IF EXISTS "studio_guard_locked_version"();
DROP FUNCTION IF EXISTS "studio_purge_allowed"();

-- DropForeignKey
ALTER TABLE "CustomizerTemplate" DROP CONSTRAINT "CustomizerTemplate_artworkVersionId_fkey";

-- DropForeignKey
ALTER TABLE "Design" DROP CONSTRAINT "Design_templateSnapshotId_fkey";

-- DropForeignKey
ALTER TABLE "ProductBaseVariant" DROP CONSTRAINT "ProductBaseVariant_productBaseId_fkey";

-- DropForeignKey
ALTER TABLE "ProductionTemplate" DROP CONSTRAINT "ProductionTemplate_productBaseId_fkey";

-- DropForeignKey
ALTER TABLE "ProductionTemplate" DROP CONSTRAINT "ProductionTemplate_templateFileId_fkey";

-- DropForeignKey
ALTER TABLE "MockupTemplate" DROP CONSTRAINT "MockupTemplate_productBaseId_fkey";

-- DropForeignKey
ALTER TABLE "MockupTemplateView" DROP CONSTRAINT "MockupTemplateView_mockupTemplateId_fkey";

-- DropForeignKey
ALTER TABLE "MockupViewAsset" DROP CONSTRAINT "MockupViewAsset_viewId_fkey";

-- DropForeignKey
ALTER TABLE "MockupViewAsset" DROP CONSTRAINT "MockupViewAsset_fileId_fkey";

-- DropForeignKey
ALTER TABLE "ArtworkVersion" DROP CONSTRAINT "ArtworkVersion_artworkId_fkey";

-- DropForeignKey
ALTER TABLE "ArtworkVersion" DROP CONSTRAINT "ArtworkVersion_productBaseId_fkey";

-- DropForeignKey
ALTER TABLE "ArtworkVersion" DROP CONSTRAINT "ArtworkVersion_customizationProfileId_fkey";

-- DropForeignKey
ALTER TABLE "ArtworkLayer" DROP CONSTRAINT "ArtworkLayer_artworkVersionId_fkey";

-- DropForeignKey
ALTER TABLE "ArtworkLayer" DROP CONSTRAINT "ArtworkLayer_fileId_fkey";

-- DropForeignKey
ALTER TABLE "CustomizationZone" DROP CONSTRAINT "CustomizationZone_profileId_fkey";

-- DropForeignKey
ALTER TABLE "GeneratedMockup" DROP CONSTRAINT "GeneratedMockup_artworkVersionId_fkey";

-- DropForeignKey
ALTER TABLE "GeneratedMockup" DROP CONSTRAINT "GeneratedMockup_viewId_fkey";

-- DropForeignKey
ALTER TABLE "GeneratedMockup" DROP CONSTRAINT "GeneratedMockup_productBaseVariantId_fkey";

-- DropForeignKey
ALTER TABLE "GeneratedMockup" DROP CONSTRAINT "GeneratedMockup_fileId_fkey";

-- DropIndex
DROP INDEX "CustomizerTemplate_artworkVersionId_idx";

-- DropIndex
DROP INDEX "Design_templateSnapshotId_idx";

-- DropIndex
DROP INDEX "StoredFile_shop_sha256_idx";

-- AlterTable
ALTER TABLE "CustomizerTemplate" DROP COLUMN "artworkVersionId",
DROP COLUMN "studioVariantMap";

-- AlterTable
ALTER TABLE "Design" DROP COLUMN "frozenAt",
DROP COLUMN "orderManifest",
DROP COLUMN "templateSnapshotId";

-- DropTable
DROP TABLE "ProductBase";

-- DropTable
DROP TABLE "ProductBaseVariant";

-- DropTable
DROP TABLE "ProductionTemplate";

-- DropTable
DROP TABLE "MockupTemplate";

-- DropTable
DROP TABLE "MockupTemplateView";

-- DropTable
DROP TABLE "MockupViewAsset";

-- DropTable
DROP TABLE "Artwork";

-- DropTable
DROP TABLE "ArtworkVersion";

-- DropTable
DROP TABLE "ArtworkLayer";

-- DropTable
DROP TABLE "CustomizationProfile";

-- DropTable
DROP TABLE "CustomizationZone";

-- DropTable
DROP TABLE "GeneratedMockup";

-- DropTable
DROP TABLE "TemplateSnapshot";

-- Forget the migration so `prisma migrate deploy` can apply it again.
DO $$
BEGIN
  IF to_regclass('"_prisma_migrations"') IS NOT NULL THEN
    DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261212150000_studio_foundation';
  END IF;
END
$$;
