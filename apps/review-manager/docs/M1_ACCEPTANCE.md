# Milestone 1 acceptance: Foundation and Shopify integration

Date: 2026-12-19. Branch `feat/review-manager`. Spec TTRM-SPEC-001 section 10, M1.
Nothing was deployed, no Shopify app was created and no store was touched. The Customizer app, Studio, the Creative Platform and the theme were not modified.

## Result
Code-complete and tested with a fake Shopify API and real PostgreSQL (PGlite). **Two acceptance items need the real dev store** and are blocked on creating the dev app in the Dev Dashboard (Ryan's Shopify login).

| M1 acceptance item | Status | Evidence |
|---|---|---|
| Shopify authentication works | **Pending live check** | Uses the same library and config as the live Customizer app (token exchange, expiring offline tokens, single-merchant). Webhook authentication verified with the real library: `app/routes/__tests__/webhooks-hmac.test.ts`. Admin login can only be shown on the dev store. |
| Correct product and order data can be retrieved | **Pending live check** | Queries and mapping tested against Shopify-shaped responses (`sync-webhooks.test.ts`); GraphQL field names to be confirmed by the first live sync. |
| Webhooks are verified and idempotent | Done | Valid signature accepted; wrong signature and changed body refused (401) with nothing stored; replay recorded once; several deliveries for one order share one job; re-sync gives identical rows. Built server answers 400 to unsigned requests (smoke test). |
| Missing permissions are detected and documented | Done (detection), live result pending | `permissions.server.ts` lists granted scopes and probes protected customer data with a real order; shown on the app's Setup page. Missing protected data stops sync jobs at once and marks deliveries FAILED. Required permissions documented in README and the architecture report. |

## Deliverables
| Deliverable | Where |
|---|---|
| App foundation | `apps/review-manager` (React Router 7, Shopify app library, Express server with query-free request logs, Dockerfile, worker) |
| Authentication | `app/shopify.server.ts`, `app/routes/auth.$.tsx`, `app/routes/app.tsx` |
| Database migrations | `prisma/migrations/20261219120000_review_manager_baseline` (+ `down.sql`): products, orders, order_items, reviews, review_customers, review_verifications, review_audit_logs, rating_summaries, app_settings, webhook_events, jobs, Session |
| Product sync | `products/create|update|delete` webhooks + "Import all products" backfill |
| Order sync | `orders/create|updated`, `refunds/create` webhooks; each re-reads the order from Shopify and recomputes eligibility per line item |
| Webhook processing | `webhook_events` (never deleted), job queue with retries, permanent-error handling |

## Tests run (all pass)
`npm test`: **73 tests in 7 files**, 6 s. `npm run typecheck`: clean. `npm run build`: server + worker built.

| File | Covers |
|---|---|
| `lib.test.ts` (17) | GID parsing and rejection, order-number normalization, display name rules from spec 2.4, email normalization, keyed hash, AES-GCM with tamper detection |
| `eligibility.test.ts` (19) | Every spec 2.1 rule, the three spec 2.2 examples, partial refund, partial fulfillment, multi-line products |
| `db-rules.test.ts` (12) | Unique order+product under parallel inserts, rating 1–5, blank content, PENDING-only insert, every allowed and refused transition, no delete, append-only audit, summary from PUBLISHED only, rebuild after corruption |
| `sync-webhooks.test.ts` (14) | Mapping, partial-order refusal, exact name lookup, protected-data error, sync stores only email hash, idempotency, refund/cancel updates, outage retry without writing, permission failure, product delete keeps row, queue max attempts |
| `privacy-permissions.test.ts` (4) | Data request, customer redact (review kept, hidden, rating fixed), scope and protected-data detection |
| `webhooks-hmac.test.ts` (4) | Real HMAC verification |
| `migrations.test.ts` (3) | Migrations equal the Prisma schema (`prisma migrate diff`), every migration has `down.sql`, `down.sql` removes everything |

Limits of this evidence: PGlite serves one connection, so the parallel-insert test proves the constraint, not real concurrency. A multi-connection test on real PostgreSQL is in M6.

## Decisions recorded
`docs/decisions/0001` IDs as GIDs · `0002` separate app · `0003` eligibility details (owner confirmation requested) · `0004` personal data and privacy webhooks (redact behaviour: owner confirmation requested).

## Needed from Ryan to close M1
1. Create the dev app in the Dev Dashboard and enable protected customer data (Level 1 + Email + Name). Steps in README "First setup".
2. OK to create Railway services `review-manager-dev` + its own Postgres in the `development` environment (paid usage, roughly $5–10/month).
3. Answers to the open questions: email provider (blocks M2), `write_products` for card stars, `read_all_orders`, redact and shop/redact behaviour, eligibility defaults in 0003.
