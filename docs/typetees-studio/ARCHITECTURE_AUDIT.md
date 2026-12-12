# Typetees Studio, Phase 0: Architecture audit

Date: 2026-12-12. Scope: audit and planning only. Nothing was implemented, migrated, deployed or changed on any Shopify store.

Audited code: branch `feat/first-six-products` (commit `16603d0`, unpushed), which is `main` (the live "Typetees Signature" redesign, merged from `feat/brand-redesign`) plus three commits: locked-artwork customizer zones, the launch artwork generator/catalog, and the product-launch docs. Studio must extend this branch, not `main`, because the zone mode it builds on is **not on `main` and not in production yet** (verified: `app/customizer/zones.ts` does not exist on `main`).

Every statement below comes from reading the file named. Where something does not exist, it says so.

---

## 1. Current system at a glance

```
Shopify store (5nam01-r0 prod, typetees-development dev)
  ├─ Theme "Typetees Signature" (themes/typetees-theme)
  │    product.json holds the app block "customizer"
  ├─ App proxy  /apps/typetees/*  ──────────┐
  ├─ Embedded admin (App Bridge)  ──────────┤
  └─ Webhooks orders/create, orders/cancelled, refunds/create, compliance
                                            ▼
Railway project "typetees"
  web     node server/index.mjs (Express + React Router 7 SSR), WORKER_ENABLED=false
  worker  same image, npm run worker (polls the Job table)
  postgres Railway Postgres 18 (private network)
Cloudflare R2  typetees-production-files (private, prefix typetees/)
```

One monorepo, one Shopify app (`apps/typetees-customizer`), one theme, one design-system package. There is no separate API service, no Redis, no queue broker: the job queue is a Postgres table.

| Layer | Technology | Where |
|---|---|---|
| Server framework | React Router 7.18 (framework mode, file routes via `flatRoutes()`) | `app/routes.ts`, `app/routes/*` |
| HTTP server | Express 4 wrapper with log redaction and `trust proxy` | `server/index.mjs`, `server/app.mjs`, `server/safe-url.mjs` |
| Shopify | `@shopify/shopify-app-react-router` v4, Admin API `2026-07`, `AppDistribution.SingleMerchant`, expiring offline tokens | `app/shopify.server.ts` |
| Admin UI | Polaris web components (`s-page`, `s-box`, `s-number-field`…) + design-system CSS | `app/routes/app.*.tsx`, `app/styles/*` |
| DB | Prisma 6 + PostgreSQL everywhere (PGlite locally and in tests) | `prisma/schema.prisma`, one baseline migration `20261211150000_postgres_baseline` |
| Files | `StorageBackend` interface: local disk or S3/R2 | `app/services/storage.server.ts` |
| Images | sharp 0.35.6, @resvg/resvg-js 2.6, pdf-lib 1.17 | `app/services/images.server.ts`, `app/services/print.server.ts` |
| Storefront customizer | Vanilla TS bundle (esbuild IIFE) inside a theme app extension | `storefront/customizer/*` → `extensions/customizer-block/assets/customizer.js` |
| Background work | Durable `Job` table + polling worker | `app/models/jobs.server.ts`, `app/worker.server.ts`, `app/worker.main.ts` |
| Infra as code | Railway config (web, worker, postgres; 1 replica each) | `.railway/railway.ts` |
| Tests | Vitest, in-memory PGlite per file, 119 tests green at last run | `app/**/__tests__`, `app/test/harness.ts`, `app/test/test-db.ts` |

Scopes (dev and production toml): `write_products, write_orders, read_orders, write_app_proxy`. **No `write_files`, no `write_publications`.** This matters for Studio (section 5.3).

---

## 2. Component inventory and reuse verdict

Legend: **Reuse as is** / **Extend** (additive change) / **Replace for Studio** / **Missing**.

### 2.1 App shell, auth and admin routes

| File | Current responsibility | Verdict | Required changes |
|---|---|---|---|
| `app/shopify.server.ts` | Configures the Shopify app, Prisma session storage, exports `authenticate`, `unauthenticated` | Reuse as is | None. Studio routes use `authenticate.admin(request)` like every admin page. |
| `app/routes/app.tsx` | Admin layout: auth check, App Bridge provider, `s-app-nav` (Home, Products, Designs, Print queue) | Extend | Add a "Studio" nav entry behind a `STUDIO_ENABLED` flag. |
| `app/routes/app._index.tsx` | Branded dashboard (counts, links) | Extend (later) | Optional Studio tiles. |
| `app/routes/app.templates._index.tsx`, `app.templates.$id.tsx` | List and edit `CustomizerTemplate` per Shopify product: print areas (numeric % box fields over the product photo), text/image rules, DPI, zones **as raw JSON in a textarea** | Extend | Mark Studio-managed templates read-only here (edits go through Studio) so a manual save can't overwrite a Studio config. The box preview markup is a starting point for the placement/zone editors; there is no drag editing today. |
| `app/routes/app.designs.*` | Customer design list/detail, signed links (30 min) to mockups and print files, regenerate, mark printed | Reuse | Later: show artwork/version and the production manifest for Studio products. |
| `app/routes/app.queue.tsx` | Print queue: job stats, retry failed jobs | Reuse | New job types appear automatically; add filters for Studio job types. |
| `app/routes/auth.$.tsx`, `healthz.tsx` | OAuth callback, health check | Reuse as is | None. |

**Authentication / roles:** there is no app-level user or role model. Anyone who can open the app in Shopify admin can do everything. The app uses offline tokens only (no `useOnlineTokens`), so actions are not attributed to a staff member today. For "publishing requires admin approval" we need at least to record *who* approved: the embedded-app session token carries the staff user id (`sub`); confirm in implementation that `authenticate.admin` exposes it in this package version (UNVERIFIED), else enable online tokens for Studio routes.

### 2.2 Database models (`prisma/schema.prisma`)

| Model | Responsibility | Verdict | Required changes |
|---|---|---|---|
| `Session` | Shopify sessions | Reuse as is | None. |
| `CustomizerTemplate` | One per Shopify product (`@@unique([shop, productId])`); `config` = JSON `TemplateConfig`, mirrored to `$app:customizer` metafield | **Extend; keep as the Customizer's runtime contract** | Add nullable `artworkId` (Studio owner), `managedBy` (`manual`/`studio`), `configVersion` int. Studio *compiles* into this row; the Customizer keeps reading it. |
| `Design` | Customer design; `document` JSON; access token; order link; status draft→ordered→printed/cancelled | **Reuse; extend additively** | Add nullable `templateSnapshot` (the compiled config at order time) and `artworkId`/`artworkVersion`. Today the render job reads the *current* template (`readTemplateConfig(design.template.config)` in `render-job.server.ts`), so editing a template after an order changes that order's print file. Studio makes edits frequent, so this must be fixed first (see risks). |
| `StoredFile` | Any stored file; `kind` string (`upload|preview|print_png|print_pdf|mockup`); optional `designId`; storage key `{shop}/{kind}/{yyyy-mm}/{random}.{ext}` | **Reuse as the single file table** | New `kind` values for Studio assets; `designId` already nullable. Studio tables reference files by id. Extend the `EXT` map (`files.server.ts`) for `image/webp` and `image/tiff` if accepted. |
| `Job` | Durable queue with dedupe key, retries, backoff, lock timeout | Reuse | Add job types to the `JobType` union and handlers in `worker.server.ts`. |

There is **no** Product, ProductBase, Artwork, Mockup, Supplier or Listing model. Supplier data lives only in `scripts/product-launch/catalog.ts` and in a `$app:fulfillment` product metafield written by the launch script (not declared in `shopify.app.toml`).

### 2.3 Files, R2 and signed URLs

| File | Responsibility | Verdict | Required changes |
|---|---|---|---|
| `app/services/storage.server.ts` | `LocalDiskStorage` / `S3Storage` (R2 via `R2_ACCOUNT_ID` or `S3_ENDPOINT`), safe-key check, private bucket assumption | Reuse as is | None. Large masters (Hawaiian panels ~0.6 MB PNG each, up to tens of MB for other artwork) fit `put(Buffer)`; streaming is a later optimisation. |
| `app/models/files.server.ts` | `storeFile`, `getFile`, `readFileBytes`, cleanup of orphan uploads and stale drafts | Extend | Add `FileKind`s; make sure `deleteOrphanUploads` / `deleteStaleDrafts` never touch Studio kinds (they filter `kind: "upload"` / draft designs today, so they are already safe; add a test). |
| `app/services/signing.server.ts` | HMAC `file:{id}:{exp}` signatures, `signedFileUrl`, access tokens | Reuse as is | None. Studio previews in admin use 30-min links like the designs page. |
| `app/routes/files.$id.tsx` | Serves a file only with a valid signature; `nosniff`, sandbox CSP | Reuse as is | None. |
| `app/routes/proxy.uploads.tsx` + `app/services/images.server.ts` | Customer uploads: size limit, decode + re-encode (strips EXIF), max 12,000 px/side, PNG/JPEG/WebP | Extend for Studio | Artwork upload needs different limits (larger files, no re-encode to JPEG, keep 16-bit/ICC info for inspection, DPI check). Write `validateArtwork()` next to `normalizeUpload()`; reuse the decode-and-verify approach. |

### 2.4 Rendering and production files

| File | Responsibility | Verdict | Required changes |
|---|---|---|---|
| `app/customizer/render.ts` | Pure SVG builder used for storefront preview, mockups and print files: text/image layers clipped to the area, locked artwork drawn **stretched to the whole area** (`preserveAspectRatio="none"`), mockup = photo + layers translated into a flat box | Reuse for production; **not enough for mockups** | Production: unchanged. Mockups: the flat box has no perspective, warp, mask or shading; Studio needs a separate mockup engine (see MOCKUP_RENDERING_DESIGN.md). |
| `app/customizer/zones.ts` | Personalization zones: max 2 per template, ASCII charset, shrink-to-fit with real font metrics, `buildZoneDesign` rebuilds layers server-side from field values | **Reuse as is** | This *is* Studio's customization model. Studio stores `PersonalizationZone[]` per artwork. |
| `app/customizer/schema.ts` | `TemplateConfig`, `parseTemplateConfig`, `parseDesign`, `toStorefrontConfig` (metafield v2) | Reuse; extend | Add optional `artworkFileId` per area (server-only, stripped from the storefront config) so print uses the R2 master instead of a CDN URL. |
| `app/services/print.server.ts` | resvg → PNG at template DPI with pHYs, PDF per area at physical size, 1200 px mockup | Reuse | For Studio products also emit a **production manifest** listing every supplier view, including static panels (today only personalized areas are rendered; static panels are left to the operator, see SPEC "Files sent to PrintDoors"). |
| `app/services/render-job.server.ts` | Loads design + template, downloads mockup/artwork **only from Shopify CDN hosts** (SSRF guard), renders, replaces old files, then syncs the order metafield | Extend | Read artwork from `StoredFile` when `artworkFileId` is set (no network, no public URL); use `Design.templateSnapshot` when present. |
| `app/services/fonts.server.ts`, `app/customizer/fonts.ts`, `font-metrics.ts` | Bundled OFL fonts (expo-google-fonts packages) and metrics | Reuse as is | Studio zone editor offers the same `FONT_FAMILIES`. |

### 2.5 Background jobs

`app/models/jobs.server.ts` + `app/worker.server.ts`: atomic claim via conditional update, exponential backoff (15 s × 2^n, max 1 h), 10-min lock timeout, dedupe keys that re-queue finished jobs. Types: `render_design`, `cleanup_uploads`, `sync_order_metafield`. One worker replica on Railway, polling every 1 s.

Verdict: **reuse**. Add `studio_validate_artwork`, `studio_render_mockup`, `studio_build_masters`, `studio_push_listing`. Concern: renders run serially in one process; a batch of 3 artworks × 6 views at 2048 px is fine, but memory spikes (sharp + raw RGBA buffers for warps) must be bounded (`sharp.concurrency(1)`, process one view per job).

### 2.6 Shopify Admin API integration

| File | Responsibility | Verdict | Required changes |
|---|---|---|---|
| `app/models/templates.server.ts` | `metafieldsSet` for `$app:customizer`, delete, `customizable` tag add/remove; `gql()` helper that throws on `userErrors` | Reuse | Studio publishing calls the same helpers after compiling. |
| `app/services/order-metafield.server.ts` | Writes `$app:print_files` on orders via `unauthenticated.admin(shop)` | Reuse | Add artwork id/version to the JSON (additive, `version: 1` stays readable). |
| `scripts/product-launch/setup-dev-products.ts` | Dev-store-only script: `productSet` (synchronous) **as DRAFT**, idempotent by handle, refuses to touch non-DRAFT products, staged uploads + `productCreateMedia` with processing poll, `$app:fulfillment` metafield with supplier variant map, writes `CustomizerTemplate` and metafield | **Promote into a server service** | This is 70% of the publishing module. Move the GraphQL pieces into `app/services/studio/shopify-listing.server.ts`, keep the DRAFT-only and ownership guards, drop the "artwork library" draft product trick (masters move to R2). |
| `scripts/dev-admin.ts` | Offline admin client for scripts | Reuse for scripts | None. |

Product/variant mapping today: launch script builds SKUs `TT-<KEY>-<OPTION>` and stores `{sku: {sizeId, colorId, variantCode, cost}}` in `$app:fulfillment`. There is no DB table for it and nothing in the app reads it yet. Order routing to the supplier is manual (PrintDoors API keys are blocked).

### 2.7 Storefront customizer

| File | Responsibility | Verdict |
|---|---|---|
| `extensions/customizer-block/blocks/customizer.liquid` | Reads `product.metafields['$app'].customizer.value`, passes config, variant images, strings, proxy path to the bundle | Reuse as is |
| `storefront/customizer/main.ts` (1,186 lines) | Editor UI, zone fields, live SVG preview, save + add-to-cart, hidden `properties[_design_id]`, localStorage resume, "carted" lock | Reuse as is (Phase 1–5); extend later for multi-view stage |
| `storefront/customizer/api.ts` | Proxy client: `upload`, `save`, `load`, `duplicate`, `list`, `fontUrl` | Reuse as is |
| `app/routes/proxy.designs.tsx`, `proxy.designs.$id.tsx`, `app/services/designs-api.server.ts`, `app/services/proxy.server.ts` | Signed app-proxy requests, rate limits, server-side `parseDesign` against the stored template, cart properties `{Design, _design_id}` | Reuse as is |

Product loading: the storefront never asks the server for product config; it reads the metafield rendered by Liquid. The locked artwork is shown from `area.artworkUrl` through Shopify's image CDN (`shopifyImage(url, 1600)`), and the stage photo from `area.mockupUrl` or the variant image. **Consequence:** Studio can drive the existing Customizer without code changes by writing a compiled `TemplateConfig` (with a web-resolution artwork preview on the Shopify CDN) to `CustomizerTemplate` and the metafield.

### 2.8 Orders and webhooks

`webhooks.orders.create.tsx` → `processOrderCreated` (reads `_design_id` line property, `linkDesignToOrder` idempotently, copies a design if it is already on another line, warns on product mismatch, enqueues `render_design`). `orders.cancelled` and `refunds.create` move designs to `cancelled` (full refund only) and re-sync the order metafield. Compliance webhooks redact customers and delete shop data (including all `StoredFile`s and templates).

Verdict: **reuse unchanged.** Note for Studio: `SHOP_REDACT` deletes all files for the shop, which would include Studio assets. That is correct for a redact, but means Studio assets must also be backed up outside the app's shop scope if they are business IP (see risks).

### 2.9 Launch tooling from `feat/first-six-products`

| File | What it gives Studio |
|---|---|
| `scripts/product-launch/catalog.ts` | Verified PrintDoors variant data for all six products (size/color ids, variant codes, cost, weight, shipping) and print areas in mm. **Seed data for Product Bases.** |
| `scripts/product-launch/art.ts` | Original artwork drawn in code (SVG), area sizes in mm, Hawaiian panel aspect math and chest badge position (marked PROVISIONAL). Test-artwork source. |
| `scripts/product-launch/build-artwork.ts` | Renders masters at DPI with sharp, writes `manifest.json` with sha256, renders previews with the real `renderLayers`. Pattern for `studio_build_masters`. |
| `docs/product-launch/design/*/SPEC.md`, `manifest.json` | VERIFIED/UNVERIFIED labelling per field. Reuse the labels in Product Base specs. |

The "mockups" there are **code-drawn stage illustrations** (`stageSvg`), not photos. There are no blank product photos, masks or model photography in the repo.

### 2.10 Design system (from the redesign)

`packages/typetees-design-system` (tokens, `tt-*` component CSS, `npm run ds:sync`/`ds:check`) already feeds `app/styles/typetees-*.css`. Studio pages should use the same tokens and Polaris web components; no new UI framework.

---

## 3. What does not exist (must be built)

1. Product Base, Mockup Template, Artwork, Customization Config, Generated Mockup and Shopify Listing models.
2. Artwork validation (DPI vs. physical area, aspect ratio, color space, alpha, file type) for merchant artwork.
3. Mockup engine: masks, perspective/mesh warp, cylindrical wrap, displacement, shading/highlight blending, multi-view packs.
4. Admin UIs: Product Base library, mockup view editor (corner/mesh points, mask upload), artwork manager, placement editor, visual zone editor (zones are raw JSON today), review & publish screen.
5. Shopify listing service with ownership marker, diff preview and explicit approval.
6. Template versioning / snapshot on order.
7. Production manifest covering *all* supplier views for an order line.
8. Staff attribution for approvals.

---

## 4. Main findings and risks found during the audit

| # | Finding | Severity | Where |
|---|---|---|---|
| F1 | Zone mode (locked artwork) is only on the unpushed branch; production runs without it | Blocking dependency | `feat/first-six-products` |
| F2 | Render job reads the current template, not the one the customer ordered against | High (correctness of print files) | `render-job.server.ts` |
| F3 | Locked artwork masters are hosted as **public** Shopify CDN media of an internal draft product, because the job only downloads from Shopify hosts and the app lacks `write_files` | Medium (IP exposure; anyone with the URL gets the print master) | `setup-dev-products.ts`, `render-job.server.ts` |
| F4 | Artwork is stretched to the area (`preserveAspectRatio="none"`): a master with the wrong aspect prints distorted, nothing checks it | Medium | `render.ts`, `parseTemplateConfig` |
| F5 | Static (non-personalized) panels are not part of the order's print files | Medium (manual fulfilment step can miss a panel) | `print.server.ts` |
| F6 | No roles or attribution in admin | Medium for approvals | `app.tsx`, offline sessions |
| F7 | Hawaiian panel sizes and chest position are inferred from PrintDoors' canvas data, not official templates | High for production accuracy | `art.ts`, SPEC |
| F8 | One worker, serial jobs, Railway on the $5 trial credit (expires ~2027-01-10) | Cost/capacity | `.railway/railway.ts`, memory notes |
| F9 | `$app:fulfillment` product metafield is written but not declared in `shopify.app.toml` and nothing reads it | Low | launch script |
| F10 | Zone editor is a JSON textarea | UX gap | `app.templates.$id.tsx` |

## 5. Architectural decision for Studio

### 5.1 Where Studio lives

Inside the existing Shopify app as embedded admin routes `/app/studio/*`, same Express server, same Postgres, same R2 bucket (prefix stays `typetees/`, keys `{shop}/studio_*/...`), same worker. No new service, database, Shopify app or infra. Gated by env `STUDIO_ENABLED=true` (dev first).

### 5.2 How Studio connects to the Customizer

Studio is the **authoring** side; `CustomizerTemplate` + `$app:customizer` metafield stay the **runtime contract**. Publishing an artwork compiles `ProductBase + Artwork + CustomizationConfig + stage MockupView` into a `TemplateConfig`, writes it to the `CustomizerTemplate` row of that artwork's Shopify product and to the metafield. The Customizer, design saving, cart properties, webhooks and print rendering keep working unchanged. Details in CUSTOMIZER_INTEGRATION.md.

### 5.3 Shopify

One artwork → one Shopify product, created as DRAFT via `productSet`, gallery from generated mockups via staged uploads. Activation stays a human step: in the pilot the admin approves in Studio and then sets the product Active in Shopify admin. Automatic channel publishing would need the `write_publications` scope (a new app version and re-approval on the store), so it is deferred.

### 5.4 Storage of masters

Print masters, originals, masks and mockup bases live in private R2 as `StoredFile`s. Only web-resolution previews (customizer artwork preview, stage photo, gallery mockups) go to Shopify. The render job reads masters by file id.

See DATABASE_DESIGN.md, MOCKUP_RENDERING_DESIGN.md, CUSTOMIZER_INTEGRATION.md, HAWAIIAN_SHIRT_PILOT.md and IMPLEMENTATION_ROADMAP.md.
