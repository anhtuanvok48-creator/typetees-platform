-- AlterTable
ALTER TABLE "CustomizerTemplate" ADD COLUMN     "artworkVersionId" TEXT,
ADD COLUMN     "studioVariantMap" JSONB;

-- AlterTable
ALTER TABLE "Design" ADD COLUMN     "frozenAt" TIMESTAMP(3),
ADD COLUMN     "orderManifest" JSONB,
ADD COLUMN     "templateSnapshotId" TEXT;

-- CreateTable
CREATE TABLE "ProductBase" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "lockedAt" TIMESTAMP(3),
    "category" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "supplierProductId" TEXT NOT NULL,
    "supplierCode" TEXT,
    "specs" JSONB NOT NULL DEFAULT '{}',
    "optionNames" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductBase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductBaseVariant" (
    "id" TEXT NOT NULL,
    "productBaseId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "optionValues" JSONB NOT NULL DEFAULT '[]',
    "supplierVariantCode" TEXT NOT NULL,
    "mockupColours" JSONB NOT NULL DEFAULT '{}',
    "cost" DECIMAL(10,2),
    "costCurrency" TEXT NOT NULL DEFAULT 'USD',
    "weightG" INTEGER,
    "verification" JSONB NOT NULL DEFAULT '{}',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductBaseVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionTemplate" (
    "id" TEXT NOT NULL,
    "productBaseId" TEXT NOT NULL,
    "areaKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "widthMm" DECIMAL(8,2) NOT NULL,
    "heightMm" DECIMAL(8,2) NOT NULL,
    "dpi" INTEGER NOT NULL,
    "bleedMm" DECIMAL(6,2),
    "safeInsetMm" DECIMAL(6,2),
    "wraps" BOOLEAN NOT NULL DEFAULT false,
    "supplierViewId" TEXT,
    "templateFileId" TEXT,
    "constraints" JSONB NOT NULL DEFAULT '{}',
    "verification" JSONB NOT NULL DEFAULT '{}',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MockupTemplate" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "productBaseId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "lockedAt" TIMESTAMP(3),
    "license" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MockupTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MockupTemplateView" (
    "id" TEXT NOT NULL,
    "mockupTemplateId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "config" JSONB NOT NULL,
    "configSha256" TEXT NOT NULL,
    "usedForGallery" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MockupTemplateView_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MockupViewAsset" (
    "id" TEXT NOT NULL,
    "viewId" TEXT NOT NULL,
    "assetKey" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,

    CONSTRAINT "MockupViewAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Artwork" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Artwork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArtworkVersion" (
    "id" TEXT NOT NULL,
    "artworkId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "lockedAt" TIMESTAMP(3),
    "productBaseId" TEXT NOT NULL,
    "customizationProfileId" TEXT,
    "artworkType" TEXT NOT NULL,
    "printProfile" JSONB NOT NULL DEFAULT '{}',
    "validation" JSONB NOT NULL DEFAULT '{}',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArtworkVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArtworkLayer" (
    "id" TEXT NOT NULL,
    "artworkVersionId" TEXT NOT NULL,
    "areaKey" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "zIndex" INTEGER NOT NULL DEFAULT 0,
    "fileId" TEXT NOT NULL,
    "x" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "y" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "scale" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "rotation" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "opacity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "blendMode" TEXT NOT NULL DEFAULT 'normal',
    "dpi" INTEGER,
    "colorSpace" TEXT,
    "validation" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArtworkLayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomizationProfile" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "lockedAt" TIMESTAMP(3),
    "requireDesign" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomizationProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomizationZone" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "areaKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "definition" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomizationZone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeneratedMockup" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "artworkVersionId" TEXT NOT NULL,
    "viewId" TEXT NOT NULL,
    "productBaseVariantId" TEXT,
    "sideKey" TEXT NOT NULL DEFAULT 'default',
    "colours" JSONB NOT NULL DEFAULT '{}',
    "sampleInputs" JSONB,
    "inputHash" TEXT NOT NULL,
    "engineVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "fileId" TEXT,
    "width" INTEGER NOT NULL DEFAULT 0,
    "height" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "renderedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeneratedMockup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TemplateSnapshot" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TemplateSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductBase_shop_category_status_idx" ON "ProductBase"("shop", "category", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBase_shop_key_version_key" ON "ProductBase"("shop", "key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBaseVariant_productBaseId_key_key" ON "ProductBaseVariant"("productBaseId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBaseVariant_productBaseId_supplierVariantCode_key" ON "ProductBaseVariant"("productBaseId", "supplierVariantCode");

-- CreateIndex
CREATE INDEX "ProductionTemplate_templateFileId_idx" ON "ProductionTemplate"("templateFileId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionTemplate_productBaseId_areaKey_key" ON "ProductionTemplate"("productBaseId", "areaKey");

-- CreateIndex
CREATE INDEX "MockupTemplate_productBaseId_idx" ON "MockupTemplate"("productBaseId");

-- CreateIndex
CREATE UNIQUE INDEX "MockupTemplate_shop_key_version_key" ON "MockupTemplate"("shop", "key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "MockupTemplateView_mockupTemplateId_key_key" ON "MockupTemplateView"("mockupTemplateId", "key");

-- CreateIndex
CREATE INDEX "MockupViewAsset_fileId_idx" ON "MockupViewAsset"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "MockupViewAsset_viewId_assetKey_key" ON "MockupViewAsset"("viewId", "assetKey");

-- CreateIndex
CREATE UNIQUE INDEX "Artwork_shop_key_key" ON "Artwork"("shop", "key");

-- CreateIndex
CREATE INDEX "ArtworkVersion_productBaseId_idx" ON "ArtworkVersion"("productBaseId");

-- CreateIndex
CREATE INDEX "ArtworkVersion_customizationProfileId_idx" ON "ArtworkVersion"("customizationProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "ArtworkVersion_artworkId_version_key" ON "ArtworkVersion"("artworkId", "version");

-- CreateIndex
CREATE INDEX "ArtworkLayer_fileId_idx" ON "ArtworkLayer"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "ArtworkLayer_artworkVersionId_areaKey_key_key" ON "ArtworkLayer"("artworkVersionId", "areaKey", "key");

-- CreateIndex
CREATE UNIQUE INDEX "CustomizationProfile_shop_key_version_key" ON "CustomizationProfile"("shop", "key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "CustomizationZone_profileId_key_key" ON "CustomizationZone"("profileId", "key");

-- CreateIndex
CREATE INDEX "GeneratedMockup_artworkVersionId_idx" ON "GeneratedMockup"("artworkVersionId");

-- CreateIndex
CREATE INDEX "GeneratedMockup_viewId_idx" ON "GeneratedMockup"("viewId");

-- CreateIndex
CREATE INDEX "GeneratedMockup_productBaseVariantId_idx" ON "GeneratedMockup"("productBaseVariantId");

-- CreateIndex
CREATE INDEX "GeneratedMockup_fileId_idx" ON "GeneratedMockup"("fileId");

-- CreateIndex
CREATE INDEX "GeneratedMockup_shop_status_idx" ON "GeneratedMockup"("shop", "status");

-- CreateIndex
CREATE UNIQUE INDEX "GeneratedMockup_shop_inputHash_key" ON "GeneratedMockup"("shop", "inputHash");

-- CreateIndex
CREATE UNIQUE INDEX "TemplateSnapshot_shop_sha256_key" ON "TemplateSnapshot"("shop", "sha256");

-- CreateIndex
CREATE INDEX "CustomizerTemplate_artworkVersionId_idx" ON "CustomizerTemplate"("artworkVersionId");

-- CreateIndex
CREATE INDEX "Design_templateSnapshotId_idx" ON "Design"("templateSnapshotId");

-- CreateIndex
CREATE INDEX "StoredFile_shop_sha256_idx" ON "StoredFile"("shop", "sha256");

-- AddForeignKey
ALTER TABLE "CustomizerTemplate" ADD CONSTRAINT "CustomizerTemplate_artworkVersionId_fkey" FOREIGN KEY ("artworkVersionId") REFERENCES "ArtworkVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Design" ADD CONSTRAINT "Design_templateSnapshotId_fkey" FOREIGN KEY ("templateSnapshotId") REFERENCES "TemplateSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBaseVariant" ADD CONSTRAINT "ProductBaseVariant_productBaseId_fkey" FOREIGN KEY ("productBaseId") REFERENCES "ProductBase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionTemplate" ADD CONSTRAINT "ProductionTemplate_productBaseId_fkey" FOREIGN KEY ("productBaseId") REFERENCES "ProductBase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionTemplate" ADD CONSTRAINT "ProductionTemplate_templateFileId_fkey" FOREIGN KEY ("templateFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MockupTemplate" ADD CONSTRAINT "MockupTemplate_productBaseId_fkey" FOREIGN KEY ("productBaseId") REFERENCES "ProductBase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MockupTemplateView" ADD CONSTRAINT "MockupTemplateView_mockupTemplateId_fkey" FOREIGN KEY ("mockupTemplateId") REFERENCES "MockupTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MockupViewAsset" ADD CONSTRAINT "MockupViewAsset_viewId_fkey" FOREIGN KEY ("viewId") REFERENCES "MockupTemplateView"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MockupViewAsset" ADD CONSTRAINT "MockupViewAsset_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkVersion" ADD CONSTRAINT "ArtworkVersion_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "Artwork"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkVersion" ADD CONSTRAINT "ArtworkVersion_productBaseId_fkey" FOREIGN KEY ("productBaseId") REFERENCES "ProductBase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkVersion" ADD CONSTRAINT "ArtworkVersion_customizationProfileId_fkey" FOREIGN KEY ("customizationProfileId") REFERENCES "CustomizationProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkLayer" ADD CONSTRAINT "ArtworkLayer_artworkVersionId_fkey" FOREIGN KEY ("artworkVersionId") REFERENCES "ArtworkVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkLayer" ADD CONSTRAINT "ArtworkLayer_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomizationZone" ADD CONSTRAINT "CustomizationZone_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CustomizationProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedMockup" ADD CONSTRAINT "GeneratedMockup_artworkVersionId_fkey" FOREIGN KEY ("artworkVersionId") REFERENCES "ArtworkVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedMockup" ADD CONSTRAINT "GeneratedMockup_viewId_fkey" FOREIGN KEY ("viewId") REFERENCES "MockupTemplateView"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedMockup" ADD CONSTRAINT "GeneratedMockup_productBaseVariantId_fkey" FOREIGN KEY ("productBaseVariantId") REFERENCES "ProductBaseVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedMockup" ADD CONSTRAINT "GeneratedMockup_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Immutability guards (not modelled by Prisma; plain PostgreSQL triggers).
-- Errors use SQLSTATE P0001 and start with "studio:" or "design:".
-- ---------------------------------------------------------------------------

-- Shop redact must be able to remove everything for a shop. It sets
--   SELECT set_config('typetees.studio_purge', 'on', true)
-- inside its transaction; nothing else does.
CREATE FUNCTION "studio_purge_allowed"() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('typetees.studio_purge', true), '') = 'on'
$$;

-- Version rows (ProductBase, MockupTemplate, ArtworkVersion,
-- CustomizationProfile): once "lockedAt" is set, only "status" (and
-- "updatedAt") may change, status may not go back to draft, and the row
-- cannot be deleted.
CREATE FUNCTION "studio_guard_locked_version"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF "studio_purge_allowed"() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."lockedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'studio: % % is locked and cannot be deleted', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."lockedAt" IS NOT NULL THEN
    IF (to_jsonb(NEW) - 'status' - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updatedAt') THEN
      RAISE EXCEPTION 'studio: % % is locked; create a new version instead', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'P0001';
    END IF;
    IF NEW."status" = 'draft' THEN
      RAISE EXCEPTION 'studio: % % is locked and cannot return to draft', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- Children of a version row: no insert, update or delete while the parent is
-- locked. TG_ARGV[0] = parent table, TG_ARGV[1] = foreign key column.
CREATE FUNCTION "studio_guard_locked_child"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_id text;
  locked timestamp(3);
BEGIN
  IF "studio_purge_allowed"() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  FOR parent_id IN
    SELECT DISTINCT p FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ->> TG_ARGV[1] END,
      CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ->> TG_ARGV[1] END
    ]) AS p WHERE p IS NOT NULL
  LOOP
    EXECUTE format('SELECT "lockedAt" FROM %I WHERE "id" = $1', TG_ARGV[0]) INTO locked USING parent_id;
    IF locked IS NOT NULL THEN
      RAISE EXCEPTION 'studio: % belongs to locked % %', TG_TABLE_NAME, TG_ARGV[0], parent_id USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END
$$;

-- View assets are two levels down (asset -> view -> mockup template).
CREATE FUNCTION "studio_guard_view_asset"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  view_id text;
  locked timestamp(3);
BEGIN
  IF "studio_purge_allowed"() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  FOR view_id IN
    SELECT DISTINCT v FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'INSERT' THEN OLD."viewId" END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW."viewId" END
    ]) AS v WHERE v IS NOT NULL
  LOOP
    SELECT t."lockedAt" INTO locked
      FROM "MockupTemplateView" w JOIN "MockupTemplate" t ON t."id" = w."mockupTemplateId"
      WHERE w."id" = view_id;
    IF locked IS NOT NULL THEN
      RAISE EXCEPTION 'studio: MockupViewAsset belongs to a locked MockupTemplate (view %)', view_id USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END
$$;

-- Template snapshots never change after insert.
CREATE FUNCTION "studio_guard_snapshot"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'studio: TemplateSnapshot % is immutable', OLD."id" USING ERRCODE = 'P0001';
END
$$;

-- Ordered designs (orderId set) keep their content: document, product,
-- variant, template, order line, and, once set, snapshot / manifest / frozenAt.
-- Status, customer link (redact) and order name may still change.
CREATE FUNCTION "design_guard_ordered"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."orderId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."document" IS DISTINCT FROM OLD."document"
     OR NEW."productId" IS DISTINCT FROM OLD."productId"
     OR NEW."variantId" IS DISTINCT FROM OLD."variantId"
     OR NEW."templateId" IS DISTINCT FROM OLD."templateId"
     OR NEW."orderId" IS DISTINCT FROM OLD."orderId"
     OR NEW."lineItemId" IS DISTINCT FROM OLD."lineItemId"
     OR (OLD."templateSnapshotId" IS NOT NULL AND NEW."templateSnapshotId" IS DISTINCT FROM OLD."templateSnapshotId")
     OR (OLD."orderManifest" IS NOT NULL AND NEW."orderManifest" IS DISTINCT FROM OLD."orderManifest")
     OR (OLD."frozenAt" IS NOT NULL AND NEW."frozenAt" IS DISTINCT FROM OLD."frozenAt")
  THEN
    RAISE EXCEPTION 'design: % is part of an order and is immutable', OLD."id" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ProductBase_guard_locked" BEFORE UPDATE OR DELETE ON "ProductBase"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_version"();
CREATE TRIGGER "MockupTemplate_guard_locked" BEFORE UPDATE OR DELETE ON "MockupTemplate"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_version"();
CREATE TRIGGER "ArtworkVersion_guard_locked" BEFORE UPDATE OR DELETE ON "ArtworkVersion"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_version"();
CREATE TRIGGER "CustomizationProfile_guard_locked" BEFORE UPDATE OR DELETE ON "CustomizationProfile"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_version"();

CREATE TRIGGER "ProductBaseVariant_guard_locked" BEFORE INSERT OR UPDATE OR DELETE ON "ProductBaseVariant"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_child"('ProductBase', 'productBaseId');
CREATE TRIGGER "ProductionTemplate_guard_locked" BEFORE INSERT OR UPDATE OR DELETE ON "ProductionTemplate"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_child"('ProductBase', 'productBaseId');
CREATE TRIGGER "MockupTemplateView_guard_locked" BEFORE INSERT OR UPDATE OR DELETE ON "MockupTemplateView"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_child"('MockupTemplate', 'mockupTemplateId');
CREATE TRIGGER "MockupViewAsset_guard_locked" BEFORE INSERT OR UPDATE OR DELETE ON "MockupViewAsset"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_view_asset"();
CREATE TRIGGER "ArtworkLayer_guard_locked" BEFORE INSERT OR UPDATE OR DELETE ON "ArtworkLayer"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_child"('ArtworkVersion', 'artworkVersionId');
CREATE TRIGGER "CustomizationZone_guard_locked" BEFORE INSERT OR UPDATE OR DELETE ON "CustomizationZone"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_locked_child"('CustomizationProfile', 'profileId');

CREATE TRIGGER "TemplateSnapshot_immutable" BEFORE UPDATE ON "TemplateSnapshot"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_snapshot"();

CREATE TRIGGER "Design_guard_ordered" BEFORE UPDATE ON "Design"
  FOR EACH ROW EXECUTE FUNCTION "design_guard_ordered"();
