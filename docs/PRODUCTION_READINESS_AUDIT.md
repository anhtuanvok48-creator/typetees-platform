# Production readiness audit

Date: 2026-12-11. Branch: `feat/platform`. Scope: the customizer app, the theme app extension, the Typetees theme, and the deployment setup. Nothing was deployed or published, and nothing on the production store `5nam01-r0.myshopify.com` was touched. The dev store test orders #1001 and #1002 were left in place.

## Update 2026-12-11: infrastructure prepared

Ryan chose Railway (hosting), Railway Postgres, Cloudflare R2 and a Shopify custom app for the Typetees store only. Everything that can be done without paid or production resources is done; see [DEPLOYMENT.md](DEPLOYMENT.md) for the services, costs and the approval steps.

| Item | Status |
| --- | --- |
| C1 Database | **Code done.** Prisma on PostgreSQL with a baseline migration; tests run on a real Postgres engine; dev data imported. Waits for Railway Postgres to be provisioned. |
| C2 Production app config | **Code done.** `shopify.app.production.toml` (separate app, custom distribution, `SingleMerchant`), kept in sync with the dev config by a test. Waits for the production app's client id and URL. |
| C3 File storage | **Code done.** R2 client settings, private bucket, signed links, retention. Waits for the bucket and API token. |
| C4 Customizer on the theme | Unchanged: needs `shopify app deploy --config production`. |
| C5 Hosting | **Code done.** `.railway/railway.ts` (web, worker, Postgres), `/healthz`, Docker build. Waits for the Railway project. |
| H1 Monitoring | Partly: `/healthz` and JSON logs; uptime monitor and log alert still to set up. |
| H2 Backups | Procedure written (Railway Pro scheduled backups, `pg_dump`, restore drill); not yet enabled. |

Tests: **108 in 12 files** pass (`npm run check`).

## Verdict

**Not ready to launch yet, but close.** The application code is release-candidate quality:
- The full customer flow works live on the dev store.
- The audit's code findings are fixed and covered by tests.

What blocks launch is everything around the code, none of which exists yet: production hosting, a production database, file storage, a production app configuration, and the customizer block on the live theme. Those need decisions and accounts from Ryan. Each is described below with the work it needs.

After the five Critical items and the open High items are done, the platform is ready for a soft launch: real orders, watched closely for the first weeks.

## Summary

| Priority | Open | Fixed during the audit |
| --- | --- | --- |
| Critical | 5 | 0 |
| High | 4 | 6 |
| Medium | 8 | 2 |
| Low | 6 | 1 |

## Fixed during the audit

These are code problems the audit found. Each is now fixed and has a regression test.

| Was | Problem | Fix |
| --- | --- | --- |
| High | **Reorders got no print files.** Shopify's "buy again" copies line properties, so a second order carried a `_design_id` already linked to the first order. The webhook skipped it with only a log warning, so nothing printed. The same happened when one design went on two lines. | Each extra order or line gets its own frozen copy of the design and its own print job. Redelivered webhooks don't create duplicates. |
| High | **Editing after Add to cart changed what was in the cart.** Adding "TEAM GREEN", then editing to "TEAM RED" and adding again, saved both into one design. Both lines would have printed "TEAM RED". | Once a design may be in a cart, the next edit saves a new design. Verified live: the cart kept "ONE" and "TWO" as separate designs. |
| High | **Design missing from the cart on Shopify's standard themes.** The customizer used the installments form, and the variant input named `id` shadowed `form.id`. Found in live testing. | It prefers the real add-to-cart form and reads the id attribute. Verified live. |
| High | **React Router 7.18.2 security advisories**, including unauthenticated DoS during SSR, prototype pollution, ReDoS and an open redirect. | Upgraded to 7.18.7. `npm audit --omit=dev` no longer lists react-router. |
| High | **Refunds didn't affect printing.** A fully refunded customized line stayed in "To print". | New `refunds/create` webhook. A line refunded to zero leaves the print queue; a partial refund is logged and kept. |
| High | **Webhooks pinned to a release-candidate API version** (`2027-01`, from the template), while the app uses `2026-07`. | Aligned to `2026-07`. `shopify app config validate` passes. |
| Medium | **Rate limits could be bypassed** by changing `X-Forwarded-For`, since the per-client key comes from the leftmost value. | Added a per-shop ceiling (25× the per-client limit) on top of the per-client limit. |
| Medium | **Abandoned draft designs and their uploaded images were kept forever.** | The hourly cleanup deletes drafts untouched for 90 days (`DRAFT_RETENTION_DAYS`) with their files. Uploads still used by another design are handed over instead of deleted. |
| Low | Two webhook handlers used `console.log` instead of the structured logger. | Switched to `log.info`. |

**Also added:**
- **A startup configuration check** (`app/services/config.server.ts`). In production it logs an error for missing Shopify credentials, a tunnel or placeholder `SHOPIFY_APP_URL`, or a weak `FILE_SIGNING_SECRET`. It warns about local file storage and SQLite.
- **A dedicated worker process** (`npm run worker`, built into the image). Rendering can now run apart from the web server; see M1.

## Critical: launch blockers

**C1. No production database.** `prisma/schema.prisma` uses SQLite at a fixed path (`file:dev.sqlite`). In the Docker image that file lives inside the container, so every redeploy would wipe all templates, designs, sessions and the print queue. Choose one:
- PostgreSQL (recommended): set the provider and `url = env("DATABASE_URL")`, then create a fresh baseline migration. The steps are in DELIVERY_REPORT.md, section 6.
- SQLite on a persistent volume, with exactly one instance and file-level backups.

**C2. No production app configuration.** `shopify.app.toml` is the development app:
- It has the dev `client_id`.
- Its `application_url` and redirect URL are `https://example.com`, which `app dev` rewrites to the tunnel.
- It sets `automatically_update_urls_on_dev = true`.

Running `shopify app deploy` from it would release to the dev app. Needed:
- Create or link the production app (`shopify app config link`), which writes `shopify.app.<name>.toml` with production URLs.
- Choose the distribution: a single store usually means a custom app. `app/shopify.server.ts` currently says `AppDistribution.AppStore`; set it to match.
- Request protected customer data access (order webhooks need it) for the production app.

**C3. No production file storage.** With no `S3_BUCKET`, files go to `./storage` inside the container and are lost on redeploy. Print files are the product, so provision a private S3-compatible bucket with versioning, or a persistent volume.

**C4. The customizer isn't on the Typetees theme yet.** The app block only resolves once the extension is released with `shopify app deploy`. Until then, `shopify theme dev` strips it from `templates/product.json`. After the deploy, add the "Typetees customizer" block to the product template in the theme editor and check it on a real product.

**C5. Hosting isn't provisioned.** The app needs:
- A Node 22 host with HTTPS, running the web process and the worker.
- Secrets for `SHOPIFY_API_SECRET` and `FILE_SIGNING_SECRET`.
- A public URL that goes into the production app config.

## High

**H1. No monitoring or alerting.** Failed print jobs show only in the admin Designs page and in the logs. Before launch:
- Collect the JSON logs.
- Alert on `job.failed` with `final: true`, on `config.issue`, and on webhook 5xx rates.
- Add uptime checks on the app URL.

A missed print job is a missed customer order.

**H2. Backups and restore aren't set up or tested.** Set up daily database backups with point-in-time recovery if possible, plus bucket versioning, and do one restore drill before launch.

**H3. Checkout and refunds weren't tested live.** The order flow was tested with test orders created through the Admin API, which fire the same webhook. Still to do on the dev store:
- One real storefront checkout with Shopify's test payment gateway.
- One refund.

**H4. The admin pages weren't clicked through inside the Shopify admin.** Templates and Designs are covered by route tests, but nobody has used them in the embedded admin, because the browser here isn't signed in. Walk through them once: enable a product, set the print box, download print files, mark printed.

## Medium

**M1. Rendering is CPU-heavy.**
- A two-area design takes about 2 seconds on this Mac, and part of that is synchronous (resvg), so it blocks the process it runs in.
- For production, set `WORKER_ENABLED=false` on the web service and run `npm run worker` as a separate service from the same image.
- Size the worker for peak order volume. Jobs are claimed atomically, so several workers are safe.

**M2. Rate limits are in memory.** They work per process and reset on restart. With more than one web instance, put a CDN or WAF rate limit in front of `/apps/typetees/*` uploads and saves.

**M3. Prisma CLI advisories remain.** `effect` has a ReDoS and `deepmerge-ts` a stack exhaustion issue, both through `@prisma/config`. They affect the Prisma CLI and config loading, not query handling, and are fixed only in Prisma 7, a major upgrade. Plan the Prisma 7 upgrade together with the PostgreSQL move (C1).

**M4. Some order changes aren't handled.**
- Order edits that remove a customized line (`orders/edited`) aren't handled.
- Two partial refunds that together refund a whole line only take it off the print list when Shopify includes `current_quantity` in the payload.

Staff should check the order before printing until these are handled.

**M5. Privacy requests need a manual step.** `customers/data_request` logs which designs belong to the customer, but the merchant has to compile and send them. The privacy policy should mention:
- That designs and uploaded images are stored.
- That drafts are kept for 90 days, and ordered designs as long as the order.
- That files are stored with the chosen provider.

**M6. Uploads use memory.** Each upload is buffered (up to 26 MB) and decoded by sharp. Size the instance for concurrent uploads, or lower the per-product image limit.

**M7. Theme placeholder content.** The announcement bar ("Free shipping on orders over $75"), the homepage promise of "300 DPI and on its way in 2–4 business days", the testimonials and the product highlights are sample copy. Replace them with real content, in the production store's currency. Also set up the `main-menu` and `footer` menus and the About, Contact and FAQ pages.

**M8. Mockup failures are silent.** If the product photo can't be fetched, the mockup falls back to a plain background and only a warning is logged. Print files aren't affected.

## Low

**L1. Uncommitted tunnel host.** `vite.config.ts` carries an uncommitted tunnel host (Ryan's local change). It only affects the dev server, but drop it before merging.

**L2. Template leftovers.**
- `pnpm-workspace.yaml` is left over from the template.
- GraphQL codegen and prettier aren't used in this project.

They're dev-only, so I left them out of this change.

**L3. 404 page not previewed.** The Shopify CLI theme preview crashes on 404 responses under Node 26. Check the 404 page once on an unpublished theme.

**L4. Docker image not built with Docker.** Docker isn't installed here. I simulated the image's steps in a clean copy: a production-only install (`npm ci --omit=dev`), then the server and worker builds, and both succeeded. The lock file includes the Alpine (musl) builds of sharp and resvg.

**L5. Order integrity is only logged.** A design whose product doesn't match the ordered product is linked and logged (`order.design_product_mismatch`), not blocked.

**L6. Dev data stays local.** Test data lives only in the dev store and the git-ignored local database and `storage/`. `.dockerignore` keeps both out of the image, so nothing reaches production.

## Area by area

### Architecture and code

The app is a React Router server with Prisma, a database job queue, and the theme app extension:
- Shopify stays the source of truth for products, orders and checkout.
- Routes are thin, and logic sits in `app/services` and `app/models`.
- The storefront bundle is 31 KB, loaded deferred.

One area that's simple by design: rate limits and the job queue run on the app database and in-process memory. That suits one store, but needs the changes in M1 and M2 to scale out.

### Security, authentication and authorization

**Admin:**
- Every admin route calls `authenticate.admin`, and every query is scoped to `session.shop`.
- A test confirms another shop's design returns 404.

**Webhooks:** all use `authenticate.webhook` (HMAC checked). Handlers are idempotent, and Shopify retries on errors.

**App proxy:**
- Every route except fonts verifies the signature (`authenticate.public.appProxy`).
- The customer id is taken only from the signed `logged_in_customer_id`.
- Designs need their access token or the owning customer. A wrong token returns 404, so nobody can tell whether a design exists (verified live).
- Bodies are capped, and validation runs on the server against the template, including the color palette (verified live).

**Files:**
- Only served through HMAC-signed, expiring links (30 minutes in the admin, 6 hours for upload previews).
- Responses carry `nosniff` and a `sandbox` CSP.
- Storage keys are checked against path traversal.
- Uploads are re-encoded. SVG, animated images and oversized images are rejected.
- The order metafield stores no file links, only an admin path.

**SSRF and secrets:**
- Mockup downloads only accept Shopify CDN hosts over HTTPS, with no redirects.
- Logs never include tokens. The dev scripts are guarded to the dev store and never print tokens.

### Order lifecycle

What's handled, all tested:
- `orders/create` links each line to a design and queues rendering.
- Reorders and duplicate lines get frozen copies.
- `orders/cancelled` cancels the order's designs.
- `refunds/create` cancels fully refunded lines.
- Staff can mark designs printed, and regenerate files.
- Rendering retries 5 times with backoff up to an hour. Stuck jobs are released after 10 minutes.

Gaps: M4.

### Performance, scalability, migrations, backups and recovery

- **Performance:** see M1 and M6. The storefront theme has no horizontal overflow at 375 px, the main product image loads eagerly, and the theme's own JavaScript is 25 KB.
- **Migrations:** three migrations, applied by `prisma migrate deploy` on start. They are SQLite SQL and need a new baseline for PostgreSQL (C1).
- **Backups:** none yet (H2).
- **Recovery:** covered by webhook retries, job retries and admin regeneration. The tunnel recovery procedure is in DEV_TUNNEL.md.

### Theme

Checked on the dev store at 375 px and 1280 px: home, collection, product, cart, search, contact and blog.
- Every page returns 200 with no horizontal overflow.
- Each page has one `h1`, and every image has alt text.
- Product structured data is present.
- Theme check: 66 files, no offenses.

Content and setup gaps: M7 and C4.

### Development settings and environment

| Item | Where | Production action |
| --- | --- | --- |
| Dev `client_id`, `example.com` URLs, auto-update URLs | `shopify.app.toml` | Production app config (C2) |
| `AppDistribution.AppStore` | `app/shopify.server.ts` | Match the chosen distribution (C2) |
| Tunnel host in `allowedHosts` | `vite.config.ts` (uncommitted) | Drop before merge (L1) |
| SQLite `file:dev.sqlite` | `prisma/schema.prisma` | C1 |
| Dev store id | `.shopify/project.json` (git-ignored) | None |
| Dev scripts `seed:dev`, `order:dev` | `scripts/` | Refuse to run against anything but the dev store |

Production environment variables are documented in `.env.example`, and the startup check reports missing or unsafe values.

### Dependencies

All production dependencies are used. The eight `@expo-google-fonts/*` packages supply the bundled print fonts. I didn't remove anything:
- The template's dev tooling (ESLint plugins, prettier, GraphQL codegen) is development-only.
- Removing it risks breaking `npm run lint`.

The remaining audit findings are covered in M3.

## Test results

`npm run check`: all steps pass.
- Prisma validation, typecheck and lint pass.
- **98 tests in 10 files** pass.
- Production build passes, including the worker.
- Theme check: 66 files, no offenses. Extension check: 2 files, no offenses.

Live on the dev store, verified this session:
- Block rendering, upload, save, and loading a design with its token, including the wrong-token case.
- Add to cart, the frozen-design behavior, test orders #1001 and #1002, print files, the order metafield, and cancellation.

## Recommended path to launch

1. Decide hosting, database and storage (C1, C3, C5), and the app distribution (C2).
2. Move to PostgreSQL with Prisma 7 (C1, M3). Set up backups and run a restore drill (H2).
3. Create the production app config and request protected customer data access (C2).
4. Deploy the server and worker, with monitoring and alerts (H1, M1).
5. With Ryan's approval: `shopify app deploy`, install on the production store, push the theme unpublished, and add the customizer block (C4).
6. Replace placeholder content and set up menus and pages (M7). Do one test checkout and one refund (H3), and walk through the admin (H4).
7. Publish the theme, place a real order and print it.
