-- CreateTable
CREATE TABLE "CustomizerTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "printAreas" TEXT NOT NULL DEFAULT '[]',
    "fonts" TEXT NOT NULL DEFAULT '[]',
    "colors" TEXT NOT NULL DEFAULT '[]',
    "maxTextLength" INTEGER NOT NULL DEFAULT 30,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Design" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "variantId" TEXT,
    "printArea" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "font" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Design_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "CustomizerTemplate" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomizerTemplate_shop_productId_key" ON "CustomizerTemplate"("shop", "productId");

-- CreateIndex
CREATE INDEX "Design_shop_idx" ON "Design"("shop");

-- CreateIndex
CREATE INDEX "Design_templateId_idx" ON "Design"("templateId");
