-- Milestone 6: Studio applications of artwork to Shopify products.
-- Additive only: two new tables, their indexes, foreign keys, CHECK
-- constraints and guard triggers. No existing table, column or row changes.
-- Rollback: down.sql in this folder (run by hand after a backup).

-- CreateTable
CREATE TABLE "ProductApplication" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "artworkId" TEXT NOT NULL,
    "productBaseKey" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "activeKey" TEXT,
    "activeProductId" TEXT,
    "shopifyProductId" TEXT,
    "shopifyHandle" TEXT,
    "templateId" TEXT,
    "currentVersionId" TEXT,
    "previousVersionId" TEXT,
    "preparedVersionId" TEXT,
    "mockupTemplateId" TEXT,
    "selection" JSONB NOT NULL DEFAULT '{}',
    "variantMap" JSONB NOT NULL DEFAULT '{}',
    "mediaMap" JSONB NOT NULL DEFAULT '{}',
    "preparedPayload" JSONB,
    "preparedHash" TEXT,
    "lastAppliedHash" TEXT,
    "lastShopifyUpdatedAt" TIMESTAMP(3),
    "lastShopifyFingerprint" TEXT,
    "adoptionBackupFileId" TEXT,
    "jobId" TEXT,
    "lastError" TEXT,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationEvent" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "step" TEXT,
    "result" TEXT NOT NULL,
    "actor" JSONB NOT NULL DEFAULT '{}',
    "artworkId" TEXT,
    "artworkVersionId" TEXT,
    "artworkVersion" INTEGER,
    "productBaseId" TEXT,
    "mockupTemplateId" TEXT,
    "shopifyProductId" TEXT,
    "payloadHash" TEXT,
    "previousPayloadHash" TEXT,
    "error" JSONB,
    "details" JSONB NOT NULL DEFAULT '{}',
    "durationMs" INTEGER,
    "dedupeKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductApplication_shop_status_idx" ON "ProductApplication"("shop", "status");

-- CreateIndex
CREATE INDEX "ProductApplication_shop_shopifyProductId_idx" ON "ProductApplication"("shop", "shopifyProductId");

-- CreateIndex
CREATE INDEX "ProductApplication_artworkId_idx" ON "ProductApplication"("artworkId");

-- CreateIndex
CREATE INDEX "ProductApplication_templateId_idx" ON "ProductApplication"("templateId");

-- CreateIndex
CREATE INDEX "ProductApplication_currentVersionId_idx" ON "ProductApplication"("currentVersionId");

-- CreateIndex
CREATE INDEX "ProductApplication_previousVersionId_idx" ON "ProductApplication"("previousVersionId");

-- CreateIndex
CREATE INDEX "ProductApplication_preparedVersionId_idx" ON "ProductApplication"("preparedVersionId");

-- CreateIndex
CREATE INDEX "ProductApplication_mockupTemplateId_idx" ON "ProductApplication"("mockupTemplateId");

-- CreateIndex
CREATE INDEX "ProductApplication_adoptionBackupFileId_idx" ON "ProductApplication"("adoptionBackupFileId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductApplication_shop_activeKey_key" ON "ProductApplication"("shop", "activeKey");

-- CreateIndex
CREATE UNIQUE INDEX "ProductApplication_shop_activeProductId_key" ON "ProductApplication"("shop", "activeProductId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationEvent_dedupeKey_key" ON "ApplicationEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "ApplicationEvent_applicationId_createdAt_idx" ON "ApplicationEvent"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "ApplicationEvent_shop_action_idx" ON "ApplicationEvent"("shop", "action");

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "Artwork"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "CustomizerTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "ArtworkVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "ArtworkVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_preparedVersionId_fkey" FOREIGN KEY ("preparedVersionId") REFERENCES "ArtworkVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_mockupTemplateId_fkey" FOREIGN KEY ("mockupTemplateId") REFERENCES "MockupTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_adoptionBackupFileId_fkey" FOREIGN KEY ("adoptionBackupFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "ProductApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Status and mode validation.
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_mode_check"
  CHECK ("mode" IN ('created', 'adopted'));
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_status_check"
  CHECK ("status" IN ('draft', 'prepared', 'applying', 'applied', 'failed', 'conflict', 'deleted', 'detached', 'discarded'));
-- Terminal applications release their uniqueness keys; live ones must hold them.
ALTER TABLE "ProductApplication" ADD CONSTRAINT "ProductApplication_active_keys_check"
  CHECK (
    ("status" IN ('deleted', 'detached', 'discarded') AND "activeKey" IS NULL AND "activeProductId" IS NULL)
    OR ("status" NOT IN ('deleted', 'detached', 'discarded') AND "activeKey" IS NOT NULL)
  );
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_result_check"
  CHECK ("result" IN ('ok', 'failed', 'skipped', 'conflict', 'info'));

-- Application history is append-only; applications are never deleted (they
-- end in a terminal status). Only the shop purge (typetees.studio_purge,
-- see studio_purge_allowed) may delete them.
CREATE FUNCTION "studio_guard_application_event"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND "studio_purge_allowed"() THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'studio: ApplicationEvent % is append-only', OLD."id" USING ERRCODE = 'P0001';
END
$$;

CREATE FUNCTION "studio_guard_application_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF "studio_purge_allowed"() THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'studio: ProductApplication % cannot be deleted; detach or discard it instead', OLD."id" USING ERRCODE = 'P0001';
END
$$;

CREATE TRIGGER "ApplicationEvent_append_only" BEFORE UPDATE OR DELETE ON "ApplicationEvent"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_application_event"();
CREATE TRIGGER "ProductApplication_guard_delete" BEFORE DELETE ON "ProductApplication"
  FOR EACH ROW EXECUTE FUNCTION "studio_guard_application_delete"();
