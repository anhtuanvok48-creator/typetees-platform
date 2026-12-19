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

## Live acceptance on the dev store (2026-12-19, in progress)

Environment: Dev App "Typetees Review Manager" (client id 146a5f94…, versions dev-2 and dev-3) on `typetees-development.myshopify.com`; Railway project `typetees`, environment `development`, service `review-manager-dev` (`https://review-manager-dev-development.up.railway.app`), schema `review_manager` in the dev Postgres. Automated results are in "Tests run" above (now **77 tests, all pass**); everything below was run against the real store and the deployed service.

| # | Live check | Result | Evidence (UTC) |
|---|---|---|---|
| L1 | Service healthy, migration applied | **Pass** | 03:57 migration `20261219120000_review_manager_baseline` applied to `review_manager`; `/healthz` 200 (03:58, 04:05, 04:30). |
| L2 | Unsigned webhooks refused | **Pass** | Unsigned POST `/webhooks` and `/webhooks/compliance` → 400 (03:58). |
| L3 | Shopify config released | **Pass** | `shopify app deploy`: `typetees-review-manager-dev-2` (04:05), `-dev-3` with `read_customers` (04:29). First attempt refused until protected customer data was requested in the Dev Dashboard. |
| L4 | Admin authentication (install + embedded open) | **Pass** | 04:07 OAuth on typetees-development, offline session created (expiring tokens), `GET /app` 200. |
| L5 | Granted scopes detected | **Pass** | Live: `read_orders, read_products, write_app_proxy` granted; `read_customers` released in dev-3 but **not yet approved on the store** (owner must reopen the app and accept). |
| L6 | Protected customer data (email) readable | **Pass** | Live order reads return the order email (checked as present, value not logged). |
| L7 | Customer name readable | **Blocked** | Shopify: `ACCESS_DENIED`, requiredAccess `read_customers` on `order.customer` (04:23 app log, 04:34 CLI). Unblocks when the owner approves the dev-3 scope update. |
| L8 | Product data retrieval (app's own query + mapping) | **Pass** | `fetchAllProducts` against the live store: 3 products, GIDs, handles, status ACTIVE and 400 px image URLs mapped correctly (04:36). |
| L9 | Order data retrieval + eligibility (app's own query + mapping) | **Pass (partial)** | `checkOrder` for #1012 PAID, #1011 VOIDED/cancelled, #1010 PAID + refunded, #1001 PENDING: status, cancel, fulfilled and refunded quantities mapped; every line item is for a deleted product (productId null), so no product is eligible, which is correct. A missing number (#9999) returns "No order with exactly that number". Run with `customer` removed from the query until L7 unblocks. Not yet covered: an order for a current product that is fulfilled (ELIGIBLE). |
| L10 | Signed webhooks accepted and queued | **Pass** | `shopify app webhook trigger` (HMAC-signed): `products/update` and `orders/updated` → 200, `webhook.received result="queued"`; `customers/data_request` → 200 (04:31). |
| L11 | End-to-end sync from a real store event | **Pending** | Needs a test order on a current product, then fulfil and refund it (store write access via `shopify store auth`, awaiting owner approval). |

### Problems found live and fixed
1. **Permission check showed "unavailable: Shopify request failed".** Cause: the Admin client throws a plain Error for a missing scope; it was classified as an outage and broke the Setup page. Fixed in `1f797c1` (classified as access_denied, logged without tokens or customer data, shown as "Protected customer data: not_granted" with Shopify's message).
2. **`order.customer` needs `read_customers` in API 2026-10.** Added to the app config and required scopes in `d8b6628` (owner chose option A).
3. **Jobs for a shop with no session retried to max attempts.** Seen with signed sample webhooks (shop `shop.myshopify.com`). Fixed in `a9e0c9c`: permanent failure, delivery FAILED with the reason.
4. **Infrastructure:** the dev Postgres service's stored password variables no longer match the live database password (web-dev uses the working one). `review-manager-dev` now uses web-dev's working credentials with `?schema=review_manager`. The postgres service itself was not changed; its stale variables are an open item for the owner.

### Unresolved (M1 is not complete)
- L7: owner approves the `read_customers` scope update (open the app in the admin once).
- L9/L11: a test order for a current product, fulfilled and then partly refunded, to show ELIGIBLE → FULLY_REFUNDED and webhook-driven sync end to end.
- Stale password variables on the dev `postgres` service (owner decision; not touched).
