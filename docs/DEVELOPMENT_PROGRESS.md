# TYPETEES_PLATFORM – Development Progress

Last updated: 2026-12-11 (platform build, branch `feat/platform`)

See [DELIVERY_REPORT.md](DELIVERY_REPORT.md) for architecture, production configuration and launch steps.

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

Latest result (2026-12-11): all steps pass. 90 tests in 10 files. Theme: 66 files, no offenses. Extension: 2 files, no offenses.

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
| Dev store, app | ⚠️ Partly verified | Customizer enabled on "The Complete Snowboard" (`npm run seed:dev`). App proxy GET verified live through Shopify and the tunnel. Saves and uploads return 500 because the running `shopify app dev` session predates the new Prisma client; needs a restart (see blockers). |

## Blockers and items waiting on Ryan

1. **Restart `shopify app dev`.** The session started at 18:12 still holds the Prisma client from before the v2 tables, so live saves and uploads fail with 500. Reads through the proxy work.
2. **Approve the new scopes on the dev store.** The installation only has `write_products` and `write_app_proxy`. Opening the app in the dev store admin prompts for `read_orders`/`write_orders`. Needed for order webhooks and the order metafield.
3. **Protected customer data access.** Order webhooks need protected customer data access (at least Level 1) configured for the app in the Partner Dashboard, even on a dev store.
4. **Add the app block in the theme editor.** Shopify removed the customizer app block from `templates/product.json` when it was synced to the development theme. The block type isn't resolvable outside the extension preview yet. After restarting `app dev`, add the "Typetees customizer" block to the product template in the theme editor, or after `shopify app deploy` the reference in `product.json` will resolve.
5. **Admin sign-in.** I can't sign in to the Shopify admin, so the admin pages are covered by tests but not clicked through inside the admin.

## Not verified yet

- The `product.metafields['$app'].customizer` path rendering inside the app block on the dev store (needs blockers 1 and 4).
- A full checkout on the dev store with a design, the order webhook, print files and the order metafield (needs blockers 1 to 3). The same flow is covered end to end in `app/services/__tests__/order-journey.test.ts` against a real SQLite database.
- 404 page in the preview: the Shopify CLI proxy fails on 404 responses under Node 26 ("Response body object should not be disturbed or locked"). The store's own preview link is behind the store password.
- Docker image build (Docker isn't installed on this machine).

## Changelog

- 2026-12-11: Platform build on `feat/platform`: customizer v2 backend (print pipeline, orders, jobs, storage, admin), storefront customizer v2, complete green and white theme, `customizable` tag sync, dev seeding script, admin designs tests, Dockerfile and `.env.example` for production.
- 2026-12-11: Phase 1 on `feat/phase-1-foundation`: data model, admin pages, theme app extension block, app proxy, compliance webhooks.
- 2026-12-11: Readiness check. Added Vitest, fixed the `scopes_update` webhook crash, added the root `npm run check`.
