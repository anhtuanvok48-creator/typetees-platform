# Review Manager on Railway (development)

Date: 2026-12-19. Scope: development only. Production is not set up.

## Layout
| Item | Value |
|---|---|
| Project / environment | `typetees` / `development` |
| Service | `review-manager-dev`, built from `apps/review-manager/Dockerfile` with `railway up` |
| Public URL | `https://review-manager-dev-development.up.railway.app` |
| Database | The existing dev `postgres` service, schema `review_manager` (isolated from the tables other services use). No new Postgres service was created. |
| Worker | In-process in the same container (`WORKER_ENABLED=true`); no separate worker service. |
| Shopify | Dev App "Typetees Review Manager (dev)", client id `146a5f94…`, store `typetees-development.myshopify.com` |

## Variables on `review-manager-dev` (names only)
`DATABASE_URL` (`?schema=review_manager`), `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES` (`read_customers,read_orders,read_products,write_app_proxy`), `EMAIL_HASH_SECRET`, `DATA_ENCRYPTION_KEY`, `WORKER_ENABLED`, `LOG_LEVEL`, `NODE_ENV`, `PORT`. From M2: `RESEND_API_KEY` (set by the owner), `EMAIL_FROM`.

## Known issue: stale password variables on the dev `postgres` service
The `postgres` service's own variables (`PGPASSWORD`, `POSTGRES_PASSWORD`, its `DATABASE_URL`) no longer match the password the running database accepts. `web-dev` uses the working password. `review-manager-dev` first copied the stale one and failed with Prisma P1000; it now uses web-dev's working credentials with `?schema=review_manager`. The `postgres` service was not changed (shared, not part of Review Manager). Anyone referencing `${{postgres.DATABASE_URL}}` will hit the same error until the owner corrects those variables.

## Deploy
From `apps/review-manager`: `railway up --service review-manager-dev --environment development --ci`. The container runs `prisma migrate deploy` (schema `review_manager`) before starting. Shopify config: `shopify app deploy --client-id 146a5f943265dfbe39cb0b5a83867bc5 --allow-updates`.
