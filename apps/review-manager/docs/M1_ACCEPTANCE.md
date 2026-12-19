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

## Live acceptance on the dev store (2026-12-19): all checks pass

Environment: Dev App "Typetees Review Manager" (client id 146a5f94…, released versions `typetees-review-manager-dev-2` and `-dev-3`) on `typetees-development.myshopify.com`; Railway project `typetees`, environment `development`, service `review-manager-dev` (`https://review-manager-dev-development.up.railway.app`), schema `review_manager` in the dev Postgres. Automated results are in "Tests run" above (now **77 tests, all pass**, typecheck and build clean). Everything below ran against the real store and the deployed service. Only test data created for this run was changed on the store (order #1014, tagged "TTRM test").

| # | Live check | Result | Evidence (UTC) |
|---|---|---|---|
| L1 | Service healthy, migration applied | **Pass** | 03:57 migration `20261219120000_review_manager_baseline` applied to `review_manager`; `/healthz` 200 (03:58, 04:05, 04:30). |
| L2 | Unsigned webhooks refused | **Pass** | Unsigned POST `/webhooks` and `/webhooks/compliance` → 400 (03:58). |
| L3 | Shopify config released | **Pass** | `shopify app deploy`: `-dev-2` (04:05), `-dev-3` with `read_customers` (04:29). The first attempt was refused until protected customer data was requested in the Dev Dashboard. |
| L4 | Admin authentication (install + embedded open) | **Pass** | 04:07 OAuth, offline session (expiring tokens), `GET /app` 200; 04:38 scope update accepted, `app/scopes_update` webhook processed. |
| L5 | Granted scopes detected | **Pass** | Setup page: `read_app_proxy, read_customers, read_orders, read_products, write_app_proxy`, "All required scopes are granted"; optional `read_all_orders`, `write_products` listed as not granted. Screenshot: `docs/evidence/m1-setup-page-live.jpg`. |
| L6 | Protected customer data | **Pass** | Setup page "Protected customer data: granted"; order reads return the email (checked as present, never logged). |
| L7 | Customer name and public display name | **Pass** | Order read check on #1012 and #1014: `nameReturned: true`, `publicName: "ANH V."` (spec 2.4 abbreviation). |
| L8 | Product data retrieval | **Pass** | "Import all products" job: `sync.products_backfilled count=3` (04:38); Setup page Products: 3. App code against the live store mapped GIDs, handles, status and 400 px images correctly. |
| L9 | Order data retrieval and eligibility | **Pass** | Existing orders #1001 PENDING, #1010 PAID + refunded, #1011 VOIDED/cancelled, #1012 PAID: statuses and quantities mapped; their only product was deleted, so no eligible product (correct). #9999 → "No order with exactly that number". Test order #1014 below. |
| L10 | Signed webhooks accepted, idempotent | **Pass** | `shopify app webhook trigger` (signed): 200 and queued (04:31). Real deliveries 04:40–04:43: `orders/create`, several `orders/updated`, `refunds/create` all 200; the deliveries for #1014 share one sync job (`cmxtxiohg…`), so repeats did not create extra work. Sample deliveries for a fake shop now fail at once (`permanent=true`, 04:34). |
| L11 | End-to-end sync from real store events | **Pass** | Test order #1014 (Mug Black + Phone Case iPhone 17, customer = store owner, marked paid manually, no notifications): after create both products NOT_FULFILLED (04:40); after fulfilment both ELIGIBLE (04:41); after refunding the phone case ($29, 04:42) the order is PARTIALLY_REFUNDED, the mug stays ELIGIBLE and the phone case is FULLY_REFUNDED (spec 2.2). Setup page: Orders 1, Order line items 2, Webhook deliveries 10 (2 failed = the fake-shop samples), Dead jobs 2 (same samples). |

### Problems found live and fixed
1. **Permission check showed "unavailable: Shopify request failed".** The Admin client throws a plain Error for a missing scope; it was treated as an outage and broke the Setup page. Fixed in `1f797c1`.
2. **`order.customer` needs `read_customers` in API 2026-10.** Added to the app config and required scopes in `d8b6628` (owner chose option A, approved on the store 04:38).
3. **Jobs for a shop with no session retried to max attempts.** Fixed in `a9e0c9c` (permanent failure with the reason); confirmed live 04:34.

### Open items (do not block M1)
- **Dev Postgres variables:** the `postgres` service's stored password variables no longer match the live database password (web-dev uses the working one). `review-manager-dev` uses web-dev's working credentials with `?schema=review_manager`. The postgres service was not changed; fixing its variables is an owner decision.
- **Line item title:** eligibility shows the line item name ("Daily Mood Club Mug - Black"), not the product title. Product rows hold the product title; decide in M2/M3 which one the review form shows.
- **Not exercised live:** `products/delete` and the privacy redact webhooks with real data (covered by automated tests).
- **Test data on the dev store:** order #1014 (tag "TTRM test"), partly refunded and archived. It can stay as a fixture.

**M1 status: complete.** Live Shopify authentication, product and order reads, protected customer data, webhooks and sync were all verified on the dev store.
