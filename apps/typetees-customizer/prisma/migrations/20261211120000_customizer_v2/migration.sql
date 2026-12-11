-- CreateTable
CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL DEFAULT 0,
    "height" INTEGER NOT NULL DEFAULT 0,
    "sha256" TEXT NOT NULL,
    "area" TEXT,
    "designId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoredFile_designId_fkey" FOREIGN KEY ("designId") REFERENCES "Design" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Job" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "runAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" DATETIME,
    "lastError" TEXT,
    "dedupeKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CustomizerTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "productHandle" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
-- v1 option columns are replaced by the JSON `config`; existing rows keep their product link
-- and start with an empty config, which the app reads as "defaults, disabled" until re-saved.
INSERT INTO "new_CustomizerTemplate" ("createdAt", "enabled", "id", "productId", "productTitle", "shop", "updatedAt") SELECT "createdAt", "enabled", "id", "productId", "productTitle", "shop", "updatedAt" FROM "CustomizerTemplate";
DROP TABLE "CustomizerTemplate";
ALTER TABLE "new_CustomizerTemplate" RENAME TO "CustomizerTemplate";
CREATE UNIQUE INDEX "CustomizerTemplate_shop_productId_key" ON "CustomizerTemplate"("shop", "productId");
CREATE TABLE "new_Design" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "document" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "accessToken" TEXT NOT NULL,
    "customerId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "orderId" TEXT,
    "orderName" TEXT,
    "lineItemId" TEXT,
    "orderedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Design_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "CustomizerTemplate" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- v1 designs (pre-release, never deployed) have no document or access token and are not carried over.
DROP TABLE "Design";
ALTER TABLE "new_Design" RENAME TO "Design";
CREATE UNIQUE INDEX "Design_accessToken_key" ON "Design"("accessToken");
CREATE INDEX "Design_shop_status_idx" ON "Design"("shop", "status");
CREATE INDEX "Design_shop_customerId_idx" ON "Design"("shop", "customerId");
CREATE INDEX "Design_shop_orderId_idx" ON "Design"("shop", "orderId");
CREATE INDEX "Design_templateId_idx" ON "Design"("templateId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_storageKey_key" ON "StoredFile"("storageKey");

-- CreateIndex
CREATE INDEX "StoredFile_shop_kind_idx" ON "StoredFile"("shop", "kind");

-- CreateIndex
CREATE INDEX "StoredFile_designId_idx" ON "StoredFile"("designId");

-- CreateIndex
CREATE UNIQUE INDEX "Job_dedupeKey_key" ON "Job"("dedupeKey");

-- CreateIndex
CREATE INDEX "Job_status_runAt_idx" ON "Job"("status", "runAt");

