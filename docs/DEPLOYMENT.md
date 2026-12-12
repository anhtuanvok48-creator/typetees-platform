# Production deployment: Railway, Railway Postgres, Cloudflare R2, Shopify custom app

Status (2026-12-11, in progress): **deployed to Railway; production app 1.0.0
released; not yet installed on the production store.** See the deployment log
in section 11.

| Piece | State |
|---|---|
| GitHub | Private repo `anhtuanvok48-creator/typetees-platform`, default branch `main` |
| Railway | Project `typetees` (id `350058ee-4266-4912-9673-653b2acc22f6`), environment `production`: `postgres` (Postgres 18), `web`, `worker`. Defined in `.railway/railway.ts`, applied with `railway config apply` |
| Domain | `https://app.typetees.com` → Railway (`web`). DNS at Dynadot: CNAME `app` → `5o8pn7om.up.railway.app`, TXT `_railway-verify.app`. Let's Encrypt certificate, auto-renewed by Railway |
| Database | Railway Postgres, private network only; migrations run in `web`'s pre-deploy step |
| Files | Cloudflare R2 bucket `typetees-production-files` (private), prefix `typetees/` |
| Shopify | Production app `75351a3b009c364bead50e8379144313` (org "My Store 6"), version 1.0.0 released |

**Cloudflare R2:** the keys live in Ryan's macOS Keychain (service
`typetees-r2-production`) and in Railway's variables; the account id and bucket
are in the git-ignored `apps/typetees-customizer/.env.r2`. `npm run r2:verify`
checks the bucket from a Mac (upload, checksum, signed links, anonymous access
refused, delete).

## 1. Architecture

```
Shopify (5nam01-r0)                Railway project "typetees"
  storefront /apps/typetees/* ──►   web     (Dockerfile, npm run start, /healthz)
  admin (embedded app)        ──►     │  WORKER_ENABLED=false
  webhooks (orders, refunds…) ──►     │
                                      ├──► postgres (Railway Postgres, private network)
                                    worker  (same image, npm run worker)
                                      │  renders print PNG/PDF + mockups
                                      └──► Cloudflare R2 bucket (private, S3 API)
```

- **web** serves the admin, app proxy, webhooks and signed file links. It never
  renders print files, so a slow render can't stall checkout-path requests.
- **worker** claims jobs from the `Job` table (atomic claim, retries with
  backoff, stuck jobs are released after the lock timeout) and runs hourly cleanup.
  Several workers are safe.
- **postgres** holds sessions, templates, designs, file records and jobs.
- **R2** holds the bytes: customer uploads, print PNGs, PDFs and mockups.

## 2. Services, plans and estimated monthly cost

Prices checked 2026-12-11 against Railway's and Cloudflare's published pricing.

| Service | Plan | What it covers | Estimated cost |
|---|---|---|---|
| Railway | **Pro, $20/month** (includes $20 of usage) | web, worker, Postgres; usage billed per minute at $20/vCPU-month, $10/GB-RAM-month, $0.15/GB-month volume, $0.05/GB egress | **$20/month** while usage stays under $20. Expected usage: web ≈ $4–6, worker ≈ $3–6 (spikes while rendering), Postgres ≈ $5–9, backups ≈ $0.5. |
| Railway (alternative) | Hobby, $5/month (includes $5) | Same services | Not recommended: **no volume backups or point-in-time recovery on Hobby**, and usage would exceed $5 (≈ $12–20 total). |
| Cloudflare R2 | Pay-as-you-go (free tier: 10 GB-month storage, 1M writes, 10M reads per month; no egress fees) | All design and print files | **$0** at launch. ≈ 3 MB per ordered design; 1,000 orders/month adds ≈ 3 GB/month, so storage stays free for roughly the first 3 months of that volume, then $0.015/GB-month (≈ $0.50/month at 40 GB). R2 needs a payment method on the Cloudflare account even inside the free tier. |
| Shopify | Custom app (custom distribution) | The production app, installed only on the Typetees store | **$0**. No app review, no App Store listing, no Billing API. |
| Domain | Optional | `app.typetees.com` pointing at the web service instead of `*.up.railway.app` | $0 if the domain is already owned. |
| **Total** | | | **≈ $20–22/month** at launch volume |

Cost alerts: set a Railway usage limit (Workspace → Usage → Usage limits), for
example a soft alert at $30 and a hard limit at $50.

## 3. Configuration in this repository

| File | Purpose |
|---|---|
| `.railway/railway.ts` | Railway infrastructure as code: Postgres, `web`, `worker`, build, pre-deploy migrations, health check, variables. Railway deprecated `railway.json` on 2026-12-01; this is the replacement format. |
| `apps/typetees-customizer/Dockerfile` | One image for web and worker: Prisma client, server build and worker build. |
| `apps/typetees-customizer/shopify.app.production.toml` | The production Shopify app. Separate client id; `automatically_update_urls_on_dev = false`. Placeholder URLs end in `.invalid` so nothing can go live by accident. A test keeps its scopes, metafields, webhooks and app proxy identical to the dev app. |
| `apps/typetees-customizer/shopify.app.toml` | The development app (unchanged). |
| `apps/typetees-customizer/.env.production.example` | Every production variable and where its value comes from. |
| `apps/typetees-customizer/.env.example` | Local development variables. |
| `apps/typetees-customizer/prisma/migrations/` | PostgreSQL migrations. The old SQLite history is kept in `prisma/sqlite-archive/`. |

### Development and production stay separate

| | Development | Production |
|---|---|---|
| Shopify app | `shopify.app.toml` (client `f1531cb1…`) | `shopify.app.production.toml` (new app) |
| Store | `typetees-development.myshopify.com` | `5nam01-r0.myshopify.com` |
| URL | Cloudflare quick tunnel | Railway domain or `app.typetees.com` |
| Database | Local Postgres (`npm run db:dev`) | Railway Postgres |
| Files | `./storage` on disk | R2 bucket `typetees-production-files` |
| Secrets | `shopify app dev` + git-ignored `.env` | Railway variables only |

The startup config check (`app/services/config.server.ts`) logs a `config.issue`
error if production runs with a tunnel, localhost, `example.com` or `.invalid`
URL, a non-Postgres or localhost database, missing R2 credentials, no file
storage, or a short signing secret.

## 4. Environment variables

Set in Railway on both services unless noted. Secrets are never committed;
`.railway/railway.ts` declares them with `preserve()` so their values live only in Railway.

| Variable | Value | Secret |
|---|---|---|
| `NODE_ENV` | `production` | |
| `DATABASE_URL` | Reference to Postgres (`${{postgres.DATABASE_URL}}`) | yes (reference) |
| `SHOPIFY_API_KEY` | Production app client id | |
| `SHOPIFY_API_SECRET` | Production app client secret | yes |
| `SHOPIFY_APP_URL` | `https://<web domain>` | |
| `SCOPES` | `write_products,write_orders,read_orders,write_app_proxy` | |
| `FILE_SIGNING_SECRET` | `openssl rand -hex 32`; same value on web and worker | yes |
| `S3_BUCKET` | `typetees-production-files` | |
| `S3_REGION` | `auto` | |
| `R2_ACCOUNT_ID` | Cloudflare account id (endpoint is derived) | |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | R2 API token, Object Read & Write, this bucket only | yes |
| `S3_PREFIX` | `typetees/` | |
| `WORKER_ENABLED` | `false` on web, `true` on worker | |
| `DRAFT_RETENTION_DAYS` | `90` | |
| `LOG_LEVEL` | `info` | |

## 5. File storage, access and retention

- The bucket is **private**. No public bucket URL, no `r2.dev` subdomain, no CORS.
  Customers and staff only reach files through the app:
  - storefront previews through the HMAC-signed app proxy;
  - print files through `/files/:id?exp&sig` links signed with
    `FILE_SIGNING_SECRET` (24 h by default) or the authenticated admin.
- Uploads are validated before storage: decoded by sharp (anything that isn't a
  real image is rejected), at most 12,000 px a side, size-limited, and re-encoded
  to PNG or JPEG. Storage keys are checked
  against a strict pattern, so no path tricks reach the bucket.
- The R2 client sends checksums only when an operation requires them
  (`requestChecksumCalculation: WHEN_REQUIRED`), which keeps current AWS SDKs
  compatible with R2, and retries up to 4 times.
- Retention, enforced by the worker's hourly cleanup:
  - Uploads never attached to a design: deleted after 7 days.
  - Draft designs never ordered: deleted with their files after `DRAFT_RETENTION_DAYS` (90).
  - Ordered designs and print files: kept (needed for reprints and disputes).
  - `shop/redact` (48 h after uninstall): all of that shop's rows and files deleted.
  - `customers/redact`: that customer's designs are unlinked from them (ordered
    designs stay for fulfilment, without personal data).
- No R2 lifecycle rule is needed; the app owns retention. Optionally add an R2
  rule to abort incomplete multipart uploads after 1 day.

## 6. Health checks and logging

- `GET /healthz` → `200 {"ok":true,"database":"ok","storage":"s3",...}` or `503`.
  It runs `SELECT 1` with a 3 s timeout and returns no shop data. Railway uses
  it to gate each deploy, so a version that can't reach the database never takes traffic.
- Logs are one JSON object per line (`level`, `time`, `msg`, fields) and appear
  in Railway's log explorer. Useful searches: `job.failed`, `job.dead`,
  `config.issue`, `order.unknown_design`, `webhook.received`.
- **Recommended alerting:** an uptime monitor on `/healthz` (e.g. Better Stack
  or UptimeRobot free tier) and a Railway log alert on `"level":"error"`.

## 7. Backups and recovery

**Postgres** (Railway Pro):
- Enable scheduled backups on the Postgres service volume: Daily (kept 6 days)
  and Weekly (kept 1 month). Point-in-time recovery is also Pro-only.
- Before every risky migration: take a manual backup in the Railway dashboard.
- Off-site logical copy, monthly or before big changes:
  `pg_dump "$DATABASE_PUBLIC_URL" -Fc -f typetees-$(date +%F).dump` (from a
  machine with `pg_dump` 16+), stored in a separate private R2 bucket.

**Files (R2):** R2 stores data redundantly; deletes are the risk, and only the
app's cleanup deletes. Print files can be regenerated from the database: re-enqueue
a `render_design` job for the design (`designId`), which rewrites its files and
the order metafield. Customer upload originals can't be regenerated, so the
database backup and the bucket are both needed for a full restore.

**Restore drill (do once before launch, then quarterly):**
1. Restore the latest Postgres backup into a new Railway environment (`staging`).
2. Point a staging web service at it with a staging R2 bucket.
3. Check `/healthz`, open the admin Designs page, and download a print file.
4. Record how long it took.

**Recovery runbook:**

| Failure | What happens | Action |
|---|---|---|
| Web crashes | Railway restarts it; deploy gate keeps a broken build out | Check logs; roll back to the previous deployment in Railway |
| Worker down | Jobs wait in `Job` (queued); nothing is lost | Restart the worker; jobs resume and stuck ones unlock automatically |
| R2 outage | Renders fail and retry with backoff (up to the job's max attempts) | After recovery, re-enqueue any `dead` jobs |
| Bad migration | Pre-deploy fails, the old version keeps running | Fix the migration; if it partly applied, restore the manual pre-migration backup |
| Database lost | App returns 503 on `/healthz` | Restore the latest backup; Shopify re-delivers recent webhooks for up to 48 h |
| Leaked secret | | Rotate: Shopify client secret (Dev Dashboard), R2 token (Cloudflare), `FILE_SIGNING_SECRET` (old links stop working, which is fine) |

## 8. Migrating data

The production database starts empty; there is **no production data to migrate**
(the app has never run in production). Development data stays in development.

For reference, `npm run db:import-sqlite` copies a pre-Postgres SQLite database
(`prisma/dev.sqlite`) into the Postgres in `DATABASE_URL`. It is idempotent and
refuses non-local databases unless `--allow-remote` is passed. It was used to move
the development store's data to the local Postgres on 2026-12-11 (1 session,
2 templates, 4 designs, 7 files, 2 jobs).

## 9. Launch steps

Steps without **[approval]** are free and reversible.

1. Push the repository to GitHub (private). Merge `feat/platform` into `main`.
2. **[approval]** Cloudflare: enable R2 (adds a payment method), create bucket
   `typetees-production-files` (location hint near Railway's region), keep public
   access off, create an API token with Object Read & Write on that bucket only.
3. **[approval]** Shopify Dev Dashboard: create the production app "Typetees
   Customizer". Put its client id in `shopify.app.production.toml`.
4. **[approval]** Railway: create the workspace on the Pro plan, set usage
   limits, `railway link`, fill in the GitHub repo in `.railway/railway.ts`,
   `railway config plan` (read-only), then `railway config apply`. This creates
   Postgres, web and worker (billable).
5. Set the secret variables in Railway (section 4). Generate the web domain;
   put it in `SHOPIFY_APP_URL` and replace `typetees-production.invalid` in
   `shopify.app.production.toml`.
6. Enable Postgres backups (Daily + Weekly). Deploy; check `/healthz` returns 200
   and the logs show no `config.issue` errors.
7. **[approval]** `shopify app deploy --config production`: releases the app
   version (URLs, webhooks, app proxy, theme app extension) to the production app.
8. **[approval]** Dev Dashboard → Distribution → Custom distribution →
   `5nam01-r0.myshopify.com` (single store) → generate the install link; Ryan
   installs it on the production store.
9. **[approval]** In the Typetees theme editor on the production store: add the
   "Typetees customizer" app block to the product template (on an unpublished
   copy first), set up templates in the app admin, test with a Shopify test order,
   then publish.
10. Run the restore drill (section 7) and a real test checkout plus refund.

## 10. Verified locally

- Prisma on PostgreSQL: baseline migration applied with `prisma migrate deploy`;
  every test runs against a real Postgres engine (PGlite) with the migrations applied.
- Full suite and builds: `npm run check` at the repository root.
- Live on the dev store against the local Postgres: upload, save, test order
  #1003 linked by the webhook, print PNG 3600×4500, PDF and mockup rendered,
  order metafield written.
- `/healthz` returns 200 against the local Postgres.
- Docker image steps (`npm ci --omit=dev`, Prisma generate, server and worker
  builds) were simulated without Docker; Railway's first build is the real test.

Not verified, because they need paid or production resources: R2 itself (the
client is tested with a stub and its settings unit-tested), Railway's build and
`railway config plan`, and the production Shopify app.

## 11. Deployment log

| When (UTC) | What |
|---|---|
| 2026-12-11 17:36 | Private GitHub repo created; `main` fast-forwarded to `feat/platform` and pushed with full history |
| 2026-12-11 17:37 | Railway project `typetees` created (trial workspace); `railway config apply` created `postgres`, `web`, `worker` |
| 2026-12-11 17:38 | Secrets set with `railway variable set --stdin` (never echoed): Shopify key/secret of the production app, `FILE_SIGNING_SECRET` (new random 32 bytes), R2 account and keys from the Keychain |
| 2026-12-11 17:39 | First deploy of `web` by local upload (`railway up apps/typetees-customizer --path-as-root`); Docker build OK, baseline migration applied, `/healthz` 200. `worker` deployed the same way, `worker.started` |
| 2026-12-11 17:40 | Custom domain `app.typetees.com` added; Ryan added the CNAME and TXT at Dynadot |
| 2026-12-11 18:25 | Domain verified, certificate issued; `https://app.typetees.com/healthz` → `{"ok":true,"database":"ok","storage":"s3"}` |
| 2026-12-11 18:30 | `shopify app deploy --config production` released version 1.0.0 (URLs, webhooks, app proxy, theme app extension) |

| 2026-12-12 02:10 | Removed the stale prodtest dev preview from the dev store (`shopify app dev clean --config prodtest`); production app proxy on the dev store is now `/apps/typetees-2` |
| 2026-12-12 02:24–02:33 | Temporary public TCP proxy on Postgres (approved by Ryan) to seed the dev-store test product; deleted afterwards |
| 2026-12-12 03:03 | Fix deployed: order metafield re-synced on cancel/refund. Railway watch patterns removed (they made path-as-root uploads skip builds) |
| 2026-12-12 03:58 | Fix deployed: request logs redact `token`, `sig`, `signature`, `hmac`, `id_token`, `session`, `code`, `state`, `access_token`, `logged_in_customer_id` (`server/safe-url.mjs`; the app now starts with `server/index.mjs` instead of `react-router-serve`). Log entries written before this keep their query strings until Railway's log retention removes them |
| 2026-12-12 06:15 | Typetees Signature redesign (approved by Ryan): `main` → `ad325da`; `web` and `worker` redeployed by local upload, `/healthz` OK |
| 2026-12-12 06:19 | `shopify app deploy --config production` released `typetees-customizer-3` (customizer block restyle; font files removed from the extension because Shopify rejects `.woff2` there) |
| 2026-12-12 06:21 | Theme "Typetees Signature" (#190409769059) pushed to 5nam01-r0 unpublished, product template points at the production app block (`01a2666c-…`, proxy `/apps/typetees`); published 06:27. Horizon (#190380507235) kept unpublished for rollback: `shopify theme publish --store 5nam01-r0.myshopify.com --theme 190380507235` |

Railway deploys from GitHub (`main`, root `apps/typetees-customizer`) once the
Railway GitHub app can read the repository; until then deploy with
`railway up apps/typetees-customizer --path-as-root --service web` (and `worker`).
