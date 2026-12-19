# Typetees Review Manager

Internal Shopify custom app that collects, verifies, moderates and displays authentic product reviews for the Typetees store.
Business rules: **TTRM-SPEC-001 v1.0** (locked). Separate app from the Typetees Customizer (docs/decisions/0002).

Status: **Milestone 1 (foundation and Shopify integration)**. See docs/M1_ACCEPTANCE.md.

## Stack
React Router 7 + `@shopify/shopify-app-react-router` 4 (Admin API 2026-10), Prisma 6 + PostgreSQL (PGlite in tests), Postgres job queue, Vitest.

## Layout
| Path | What |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/` | All spec 7.1 tables. The migration adds CHECK constraints and triggers: rating 1–5, non-blank content, new reviews PENDING only, locked status transitions, no review deletion, append-only audit log. Each migration has a `down.sql`. |
| `app/services/eligibility.ts` | Spec 2.1 rules as pure functions. |
| `app/services/shopify-orders.server.ts`, `shopify-products.server.ts` | Admin GraphQL reads (orders by id or exact name, products). Fail closed on partial data. |
| `app/services/sync.server.ts` | Idempotent upserts keyed by Shopify GID. |
| `app/services/webhooks.server.ts`, `app/routes/webhooks.tsx` | HMAC-verified intake, de-duplicated by webhook id, turned into jobs that re-read Shopify. |
| `app/services/privacy.server.ts`, `app/routes/webhooks.compliance.tsx` | Mandatory privacy webhooks. |
| `app/services/permissions.server.ts`, `app/routes/app._index.tsx` | Shows granted scopes and probes protected customer data. |
| `app/services/rating-summary.server.ts` | Summaries from PUBLISHED reviews only; full rebuild. |
| `app/worker.server.ts`, `app/models/jobs.server.ts` | Job queue and worker (retries with backoff, dead status). |

## Commands
```bash
npm install
npm test            # 73 tests, throwaway in-memory Postgres
npm run typecheck
npm run build
npm run db:dev      # local Postgres (PGlite) on port 5434 for `shopify app dev`
```

## Environment
See `.env.example`. `EMAIL_HASH_SECRET` and `DATA_ENCRYPTION_KEY` are required in production (the server refuses to start without them) and must never change once data exists (hashes and ciphertexts depend on them).

## First setup on the dev store (needs Ryan's Shopify login)
1. Dev Dashboard: create a custom app "Typetees Review Manager (dev)" for typetees-development.
2. In the app's API access settings, request **protected customer data**: Level 1 plus the **Email** and **Name** fields. Shopify grants this immediately for custom apps.
3. `shopify app config link` in this folder, then set the hosted URL (Railway service to be created) in `shopify.app.toml`.
4. `shopify app deploy` (dev app only), install on the dev store, open the app: the Setup page lists granted scopes and whether protected data works.
5. Press "Import all products from Shopify".
