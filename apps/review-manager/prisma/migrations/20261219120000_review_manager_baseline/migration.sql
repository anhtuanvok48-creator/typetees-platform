-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('ACTIVE', 'ARCHIVED', 'DRAFT', 'UNLISTED', 'DELETED');

-- CreateEnum
CREATE TYPE "EligibilityStatus" AS ENUM ('ELIGIBLE', 'NOT_PAID', 'CANCELLED', 'NOT_FULFILLED', 'FULLY_REFUNDED', 'NO_PRODUCT');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'PUBLISHED', 'REJECTED', 'HIDDEN');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('CUSTOMER', 'ADMIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'FAILED', 'IGNORED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('queued', 'running', 'done', 'failed', 'dead');

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "shopify_product_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "image_url" TEXT,
    "product_status" "ProductStatus" NOT NULL,
    "last_synced_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "shopify_order_id" TEXT NOT NULL,
    "shopify_order_name" TEXT NOT NULL,
    "email_hash" TEXT,
    "financial_status" TEXT NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "last_synced_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" TEXT NOT NULL,
    "shopify_order_line_item_id" TEXT NOT NULL,
    "shopify_order_id" TEXT NOT NULL,
    "shopify_product_id" TEXT,
    "product_title" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "fulfilled_quantity" INTEGER NOT NULL,
    "refunded_quantity" INTEGER NOT NULL,
    "eligibility_status" "EligibilityStatus" NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" TEXT NOT NULL,
    "shopify_product_id" TEXT NOT NULL,
    "shopify_order_id" TEXT NOT NULL,
    "shopify_order_line_item_id" TEXT NOT NULL,
    "customer_name_display" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "verified_purchase" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "published_at" TIMESTAMP(3),
    "moderated_by" TEXT,
    "moderated_at" TIMESTAMP(3),

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_customers" (
    "review_id" TEXT NOT NULL,
    "email_encrypted" TEXT,
    "email_hash" TEXT,
    "redacted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_customers_pkey" PRIMARY KEY ("review_id")
);

-- CreateTable
CREATE TABLE "review_verifications" (
    "id" TEXT NOT NULL,
    "email_hash" TEXT NOT NULL,
    "order_reference" TEXT NOT NULL,
    "otp_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "resend_count" INTEGER NOT NULL DEFAULT 0,
    "verified_at" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),
    "superseded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_audit_logs" (
    "id" TEXT NOT NULL,
    "review_id" TEXT NOT NULL,
    "actor_type" "ActorType" NOT NULL,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "old_status" "ReviewStatus",
    "new_status" "ReviewStatus",
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rating_summaries" (
    "shopify_product_id" TEXT NOT NULL,
    "published_review_count" INTEGER NOT NULL DEFAULT 0,
    "rating_sum" INTEGER NOT NULL DEFAULT 0,
    "average_rating" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "one_star_count" INTEGER NOT NULL DEFAULT 0,
    "two_star_count" INTEGER NOT NULL DEFAULT 0,
    "three_star_count" INTEGER NOT NULL DEFAULT 0,
    "four_star_count" INTEGER NOT NULL DEFAULT 0,
    "five_star_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rating_summaries_pkey" PRIMARY KEY ("shopify_product_id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" TEXT NOT NULL,
    "webhook_id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "subject_id" TEXT,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 8,
    "run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMP(3),
    "last_error" TEXT,
    "dedupe_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "products_shopify_product_id_key" ON "products"("shopify_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_shopify_order_id_key" ON "orders"("shopify_order_id");

-- CreateIndex
CREATE INDEX "orders_shopify_order_name_idx" ON "orders"("shopify_order_name");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_shopify_order_line_item_id_key" ON "order_items"("shopify_order_line_item_id");

-- CreateIndex
CREATE INDEX "order_items_shopify_order_id_idx" ON "order_items"("shopify_order_id");

-- CreateIndex
CREATE INDEX "order_items_shopify_product_id_idx" ON "order_items"("shopify_product_id");

-- CreateIndex
CREATE INDEX "reviews_shopify_product_id_status_published_at_idx" ON "reviews"("shopify_product_id", "status", "published_at");

-- CreateIndex
CREATE INDEX "reviews_status_created_at_idx" ON "reviews"("status", "created_at");

-- CreateIndex
CREATE INDEX "reviews_created_at_idx" ON "reviews"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_shopify_order_id_shopify_product_id_key" ON "reviews"("shopify_order_id", "shopify_product_id");

-- CreateIndex
CREATE INDEX "review_customers_email_hash_idx" ON "review_customers"("email_hash");

-- CreateIndex
CREATE INDEX "review_verifications_order_reference_email_hash_idx" ON "review_verifications"("order_reference", "email_hash");

-- CreateIndex
CREATE INDEX "review_verifications_expires_at_idx" ON "review_verifications"("expires_at");

-- CreateIndex
CREATE INDEX "review_audit_logs_review_id_created_at_idx" ON "review_audit_logs"("review_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_webhook_id_key" ON "webhook_events"("webhook_id");

-- CreateIndex
CREATE INDEX "webhook_events_status_received_at_idx" ON "webhook_events"("status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_dedupe_key_key" ON "jobs"("dedupe_key");

-- CreateIndex
CREATE INDEX "jobs_status_run_at_idx" ON "jobs"("status", "run_at");

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_shopify_order_id_fkey" FOREIGN KEY ("shopify_order_id") REFERENCES "orders"("shopify_order_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_customers" ADD CONSTRAINT "review_customers_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_audit_logs" ADD CONSTRAINT "review_audit_logs_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Integrity rules enforced by the database itself (TTRM-SPEC-001 2.2, 2.3, 2.6, 4.4, 7.2).
-- Written by hand; Prisma does not model CHECK constraints or triggers.
-- ---------------------------------------------------------------------------

ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_content_not_blank" CHECK (length(btrim("content")) > 0);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_published_has_timestamp" CHECK ("status" <> 'PUBLISHED' OR "published_at" IS NOT NULL);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_quantities" CHECK ("quantity" >= 0 AND "fulfilled_quantity" >= 0 AND "refunded_quantity" >= 0);
ALTER TABLE "review_verifications" ADD CONSTRAINT "review_verifications_counters" CHECK ("attempts" >= 0 AND "resend_count" >= 0);
ALTER TABLE "rating_summaries" ADD CONSTRAINT "rating_summaries_consistent" CHECK (
  "published_review_count" = "one_star_count" + "two_star_count" + "three_star_count" + "four_star_count" + "five_star_count"
  AND "rating_sum" = "one_star_count" + 2 * "two_star_count" + 3 * "three_star_count" + 4 * "four_star_count" + 5 * "five_star_count"
);

-- New reviews always start as PENDING (spec 2.5).
CREATE FUNCTION "ttrm_review_insert_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'ttrm: a new review must start as PENDING (got %)', NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "reviews_insert_guard" BEFORE INSERT ON "reviews"
  FOR EACH ROW EXECUTE FUNCTION "ttrm_review_insert_guard"();

-- Only the locked transitions are allowed (spec 2.6), and the order/product link never changes.
CREATE FUNCTION "ttrm_review_update_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."shopify_order_id" <> OLD."shopify_order_id"
     OR NEW."shopify_product_id" <> OLD."shopify_product_id"
     OR NEW."shopify_order_line_item_id" <> OLD."shopify_order_line_item_id" THEN
    RAISE EXCEPTION 'ttrm: a review''s order and product cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'PENDING'   AND NEW."status" IN ('PUBLISHED', 'REJECTED'))
    OR (OLD."status" = 'PUBLISHED' AND NEW."status" = 'HIDDEN')
    OR (OLD."status" = 'HIDDEN'    AND NEW."status" = 'PUBLISHED')
  ) THEN
    RAISE EXCEPTION 'ttrm: review status % -> % is not allowed', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "reviews_update_guard" BEFORE UPDATE ON "reviews"
  FOR EACH ROW EXECUTE FUNCTION "ttrm_review_update_guard"();

-- Reviews are never physically deleted during normal operation (spec 2.6).
CREATE FUNCTION "ttrm_refuse_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ttrm: rows in % are never deleted', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER "reviews_no_delete" BEFORE DELETE ON "reviews"
  FOR EACH ROW EXECUTE FUNCTION "ttrm_refuse_delete"();
CREATE TRIGGER "review_customers_no_delete" BEFORE DELETE ON "review_customers"
  FOR EACH ROW EXECUTE FUNCTION "ttrm_refuse_delete"();

-- The audit log is append-only (spec 4.4).
CREATE FUNCTION "ttrm_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ttrm: % is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER "review_audit_logs_append_only" BEFORE UPDATE OR DELETE ON "review_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "ttrm_refuse_change"();
CREATE TRIGGER "webhook_events_no_delete" BEFORE DELETE ON "webhook_events"
  FOR EACH ROW EXECUTE FUNCTION "ttrm_refuse_delete"();
