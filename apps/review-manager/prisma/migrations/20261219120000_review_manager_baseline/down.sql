-- Rollback of 20261219120000_review_manager_baseline.
-- DESTROYS ALL REVIEW DATA. Run only on an empty or backed-up database, never in production
-- without a pg_dump taken first (see docs/OPERATIONS.md).
DROP TABLE IF EXISTS "review_audit_logs", "review_customers", "reviews", "review_verifications",
  "rating_summaries", "order_items", "orders", "products", "app_settings", "webhook_events", "jobs", "Session" CASCADE;
DROP FUNCTION IF EXISTS "ttrm_review_insert_guard"(), "ttrm_review_update_guard"(), "ttrm_refuse_delete"(), "ttrm_refuse_change"();
DROP TYPE IF EXISTS "ProductStatus", "EligibilityStatus", "ReviewStatus", "ActorType", "WebhookStatus", "JobStatus";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261219120000_review_manager_baseline';
