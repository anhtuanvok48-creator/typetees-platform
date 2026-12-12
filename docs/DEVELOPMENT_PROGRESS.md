# TYPETEES_PLATFORM – Development Progress

Last updated: 2026-12-11 (platform build, branch `feat/platform`)

See [DELIVERY_REPORT.md](DELIVERY_REPORT.md) for architecture, production configuration and launch steps, and [PRODUCTION_READINESS_AUDIT.md](PRODUCTION_READINESS_AUDIT.md) for the launch verdict and open risks.

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/typetees-customizer` | Shopify embedded app (React Router 7, Prisma, Polaris web components), the `customizer-block` theme app extension, and the storefront customizer source (`storefront/`). |
| `themes/typetees-theme` | The Typetees storefront theme (green and white, Online Store 2.0, JSON templates). |
| `docs/` | This file and the delivery report. |

## How to verify the repo

```bash
npm run check
```

Runs Prisma validation, app typecheck, lint, tests, production build, theme check on the theme and theme check on the app extension.

Latest result (2026-12-11): all steps pass. 98 tests in 10 files. Theme: 66 files, no offenses. Extension: 2 files, no offenses.

## Guardrails (in force)

- No `shopify app deploy`, no theme publish, no changes to the production store `5nam01-r0.myshopify.com`, no migrations against non-local databases, no paid services.
- Dev store only: `typetees-development.myshopify.com`. The theme is previewed there as an unpublished development theme (`shopify theme dev`).
- Branches and small commits, no force-push or history rewrites.
- `apps/typetees-customizer/vite.config.ts` carries Ryan's uncommitted tunnel host change. It is never committed.

## Status by area

| Area | Status | Notes |
| --- | --- | --- |
| Template management (admin) | ✅ Done | Pick a product, edit print areas (mockup, box, physical size), fonts, colors, text and image rules, DPI, required design. Synced to the `$app:customizer` product metafield and a `customizable` product tag. |
| Storefront customizer | ✅ Done | Theme app extension block: text and image layers, drag, snap, keyboard nudge, fonts, colors, size, alignment, rotation, layer order, DPI quality check, preview dialog, saved designs, local resume. Built from `storefront/customizer/` with esbuild. |
| Design storage and retrieval | ✅ Done | App proxy (`/apps/typetees/*`) with signature check, per-design access tokens, customer-owned designs, rate limits, body limits. |
| Uploads | ✅ Done | PNG, JPEG, WebP only; re-encoded with sharp (EXIF stripped, size limits, animated images rejected). Local disk or S3-compatible storage. |
| Print files | ✅ Done | Per-area print PNG (with DPI metadata) and PDF at physical size, plus mockup PNGs, rendered by the same SVG renderer as the preview. Background job with retries. |
| Orders | ✅ Done | `orders/create` links designs to order lines and queues rendering; `orders/cancelled` marks designs; print file links written to the order's `$app:print_files` metafield. |
| Admin designs | ✅ Done | List by status with pagination, detail with mockups, signed downloads, regenerate, mark printed. |
| Privacy | ✅ Done | Compliance webhooks: customer data request logged, customer redact anonymizes designs, shop redact deletes everything for the shop. |
| Theme | ✅ Done | Home, collections with filters and sorting, product page with customizer slot, cart page and AJAX cart drawer, predictive search, mega menu, mobile menu, about, contact, FAQ, blog, article, search, 404, password, gift card, policy links in footer. |
| Dev store, theme | ✅ Verified | Previewed on the dev store: home, collection filters and sort, product variants, cart drawer (add, quantity, remove, empty state), predictive search, mobile layout, contact, blog empty state, search. |
| Dev store, app | ✅ Verified live | Through the real app proxy and tunnel: customizer block renders on the product page (extension host theme), image upload, design save (palette validation enforced), load by token (wrong token → 404), add to cart with `Design` and `_design_id`. Test orders #1001 and #1002 (`npm run order:dev`): `orders/create` linked the designs, the worker rendered print PNG 3600×4500, PDF and mockup, and the `$app:print_files` order metafield was written. Cancelling #1002 marked its design cancelled. |

## Production readiness (2026-12-11 audit)

Verdict: not ready to launch yet. The code is release-candidate quality, but production infrastructure and configuration don't exist yet. There are 5 Critical items: database, production app config, file storage, the customizer block on the theme, and hosting. There are 4 open High items: monitoring, backups, a live checkout and refund test, and an admin walkthrough. Details and the path to launch are in [PRODUCTION_READINESS_AUDIT.md](PRODUCTION_READINESS_AUDIT.md).

Fixed during the audit:
- Reorders now get their own print job.
- Editing after Add to cart no longer changes the carted design.
- Fully refunded lines leave the print queue (new `refunds/create` webhook).
- React Router security patch (7.18.7).
- Webhook API version aligned to 2026-07.
- Per-shop rate limit ceiling.
- 90-day draft retention.
- Startup config check.
- Dedicated worker process (`npm run worker`).

## Production infrastructure (prepared 2026-12-11, not provisioned)

Railway (web + worker + Postgres), Cloudflare R2 and a Shopify custom app. All configuration is in the repository and tested; nothing is provisioned or deployed. Services, costs (≈ $20–22/month) and approval steps are in [DEPLOYMENT.md](DEPLOYMENT.md).
- Database is PostgreSQL everywhere. Local: `npm run db:dev` (embedded PGlite on port 5433) and `.env` from `.env.example`. Tests: a throwaway in-memory Postgres per test file.
- `npm run db:import-sqlite` copied the old dev SQLite data to Postgres.
- `GET /healthz`, R2 client settings, stricter production config check, `shopify.app.production.toml`, `.railway/railway.ts`, `.env.production.example`.
- 108 tests.

## Open items

1. **Add the app block to the Typetees theme's product template.** Shopify strips the `shopify://apps/...` block reference from `templates/product.json` when `shopify theme dev` syncs it, because the extension isn't released yet. The block renders on the extension host theme. After `shopify app deploy` (production step, needs approval), add it in the theme editor or keep the reference in `product.json`.
2. **Admin pages inside the Shopify admin** are covered by tests but not clicked through, because the browser here isn't signed in to the admin.
3. **Cloudflare quick tunnels are unreliable.** On 2026-12-11 the tunnel dropped and new ones were rate limited for about 50 minutes. Recovery: [DEV_TUNNEL.md](DEV_TUNNEL.md) and `scripts/dev-tunnel.sh`.
4. **Test orders #1001 and #1002** exist on the dev store, tagged `typetees-dev-test`. #1002 is cancelled. Archive them in the admin when they're no longer needed.

## Not verified yet

- 404 page in the theme preview: the Shopify CLI proxy fails on 404 responses under Node 26. The store's own preview link is behind the store password.
- A storefront checkout with payment (test orders were created through the Admin API instead, which fires the same webhook).
- Docker image build (Docker isn't installed on this machine).

## Fixed from live testing

- **Design was missing from the cart on Shopify's standard themes.** The customizer picked the installments form (the first `/cart/add` form in the section), and `form.id` was shadowed by the variant input named `id`, so the hidden fields pointed at `[object HTMLInputElement]`. It now prefers the `add-to-cart-form`, or the form with a submit button, and reads the id attribute. A regression test covers it.

## Changelog

- 2026-12-12: "Typetees Signature" brand redesign on `feat/brand-redesign` (Cobalt / White / Near Black / Electric Lime, BM Daniel display + Be Vietnam Pro UI). Design system gained `tokens/brand.json`, `css/components.css` and an English Typography & Color Showcase. Theme: new hero, header, marquee, collection hero, PDP (customizable badge, shipping block), cards, cart, footer, English storefront copy (Typetees sells in the US) with no invented reviews, discounts or shipping promises; `page.showcase` template. Customizer block: two-column layout, tool tiles, icon controls (English default; vi.json kept as an optional translation). Admin: branded dashboard and a new Print Queue (`/app/queue`, filter by state, retry failed jobs). `npm run check` green (119 tests). Nothing deployed or published.

- 2026-12-12: BM Daniel Bold (WOFF2) is now the display font on Ryan's decision; Be Vietnam Pro stays the UI font and the display fallback.
- 2026-12-12: Typography foundation on `feat/design-system-typography`: font audit of `assets/fonts/BAEMIN FONT.zip` (BM Daniel on hold, no license; see FONT_AUDIT.md), new `packages/typetees-design-system` with Be Vietnam Pro (OFL) self-hosted and synced into the theme, customizer block and admin app; `npm run ds:check` added to `npm run check`.
- 2026-12-11: Production infrastructure prepared: PostgreSQL migration, Railway config, R2 storage, production Shopify app config, health check, deployment and recovery docs. Live dev order #1003 verified on Postgres.
- 2026-12-11: Production readiness audit. Fixes listed above; added PRODUCTION_READINESS_AUDIT.md.
- 2026-12-11: Live end-to-end test on the dev store passed after the order scopes and protected customer data were approved. Fixed the standard-theme cart form bug. Added `npm run order:dev`, `scripts/dev-tunnel.sh` and DEV_TUNNEL.md.
- 2026-12-11: Platform build on `feat/platform`: customizer v2 backend (print pipeline, orders, jobs, storage, admin), storefront customizer v2, complete green and white theme, `customizable` tag sync, dev seeding script, admin designs tests, Dockerfile and `.env.example` for production.
- 2026-12-11: Phase 1 on `feat/phase-1-foundation`: data model, admin pages, theme app extension block, app proxy, compliance webhooks.
- 2026-12-11: Readiness check. Added Vitest, fixed the `scopes_update` webhook crash, added the root `npm run check`.
