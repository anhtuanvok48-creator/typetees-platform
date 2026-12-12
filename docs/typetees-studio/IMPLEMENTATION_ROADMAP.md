# Typetees Studio: Implementation roadmap

Status: PLAN, awaiting Ryan's approval. Nothing below has been started.

All paths are relative to `apps/typetees-customizer/` unless they start with `docs/`, `themes/` or `packages/`. Work happens on branches from `feat/first-six-products` (it contains the zone mode Studio needs), verified with `npm run check`, dev store only. Deploys, production migrations, scope changes and anything on `5nam01-r0` need Ryan's explicit go-ahead.

## 0. Prerequisites and decisions

| # | Item | Owner | Blocks |
|---|---|---|---|
| D1 | Merge `feat/first-six-products` into `main` (zone mode). Deploying it to production is a separate, approved step | Ryan approves | Phase 5 on prod; not dev work |
| D2 | Hawaiian mockup asset source (option A licensed pack recommended, see pilot doc) and budget | Ryan | Phase 2 real views (engine work can start with a code-drawn placeholder shirt) |
| D3 | PrintDoors account to verify panel sizes | Ryan / PrintDoors | Real Hawaiian orders, not the pilot |
| D4 | Retail price for pilot listings ($49 proposed in launch plan) | Ryan | Phase 5 payload (placeholder allowed on dev) |
| D5 | Staff attribution approach (session token `sub` vs online tokens) | Claude to verify | Phase 5 approval |
| D6 | Railway: worker stays on trial credit until orders come (Ryan's decision); Studio rendering adds a little CPU | Ryan aware | Production use only |

## 1. Phases

### Phase 1: Foundation (data model, flags, storage hooks)

Dependencies: none (D1 for production later).

| Area | Files |
|---|---|
| Migration | `prisma/schema.prisma`, `prisma/migrations/<ts>_studio_foundation/migration.sql` (tables and columns in DATABASE_DESIGN.md) |
| Pure schemas/parsers | new `app/studio/categories.ts` (closed list of 6), `app/studio/product-base-schema.ts`, `app/studio/verification.ts` |
| Models | new `app/models/studio/product-bases.server.ts`, `app/models/studio/events.server.ts` |
| Files | `app/models/files.server.ts` (new `FileKind`s, EXT map), test that cleanups ignore Studio kinds |
| Snapshot | `app/models/designs.server.ts` (`templateSnapshot`, artwork ids), `app/services/render-job.server.ts` (prefer snapshot), `app/customizer/schema.ts` (`artworkFileId`, stripped in `toStorefrontConfig`), `render-job` loads artwork from `StoredFile` when set |
| Manual-editor guard | `app/models/templates.server.ts`, `app/routes/app.templates.$id.tsx` |
| Flag + nav | `app/routes/app.tsx` (`STUDIO_ENABLED`), `.env.example` |
| Studio shell | new `app/routes/app.studio._index.tsx`, `app/routes/app.studio.bases._index.tsx`, `app/routes/app.studio.bases.$id.tsx` |
| Seed | new `scripts/studio/import-launch-catalog.ts` (dev store only, imports the 6 bases as drafts from `catalog.ts`) |

Exit: bases CRUD in admin on dev; snapshot honoured by the render job; existing tests + new tests green.

### Phase 2: Mockup engine and Mockup Template Manager

Dependencies: Phase 1. D2 for real photos.

| Area | Files |
|---|---|
| Engine (pure + sharp) | new `app/studio/mockup/homography.ts`, `mesh.ts`, `cylinder.ts`, `displace.ts`, `composite.server.ts`, `render-view.server.ts`, `mockup-schema.ts` |
| Jobs | `app/models/jobs.server.ts` (`studio_render_mockup`), `app/worker.server.ts` handler |
| Models | new `app/models/studio/mockup-templates.server.ts`, `generated-mockups.server.ts` |
| UI | new `app/routes/app.studio.mockups._index.tsx`, `app.studio.mockups.$id.tsx`, `app.studio.mockups.$id.views.$viewId.tsx` (point/mesh editor with live calibration preview), small client component `app/components/studio/WarpEditor.tsx` |
| Fixtures | `app/studio/mockup/__fixtures__/calibration.png`, golden images |

Exit: a 6-view pack renders the calibration artwork correctly; golden-image tests pass; measured time/memory per view recorded in `docs/DEVELOPMENT_PROGRESS.md`.

### Phase 3: Artwork Manager, validation, placement

Dependencies: Phase 1 (Phase 2 for previews).

| Area | Files |
|---|---|
| Validation | new `app/services/studio/artwork-validate.server.ts` (sharp metadata: format, sRGB/ICC, dims, effective DPI, alpha, aspect) reusing `images.server.ts` patterns |
| Masters | new `app/services/studio/build-masters.server.ts` (tile → per-area masters; placed graphic → area master; reuses resvg/sharp like `scripts/product-launch/build-artwork.ts`) |
| Upload route | new `app/routes/app.studio.artworks.upload.tsx` (admin multipart, larger limit than customer uploads) |
| Models | new `app/models/studio/artworks.server.ts` |
| UI | `app.studio.artworks._index.tsx`, `app.studio.artworks.$id.tsx`, placement editor component `app/components/studio/PlacementEditor.tsx` |
| Jobs | `studio_validate_artwork`, `studio_build_masters` |

Exit: three pilot artworks validated, masters in R2 with sha256, warnings shown.

### Phase 4: Customization Zone Editor

Dependencies: Phase 3.

| Area | Files |
|---|---|
| UI | new `app/components/studio/ZoneEditor.tsx` (drag/resize boxes on the master preview, font/colour/limits form, live preview with `renderLayers` + `buildZoneDesign`), route `app.studio.artworks.$id.customize.tsx` |
| Models | new `app/models/studio/customizations.server.ts` (versioned; validation via `parseZones`) |
| Compile | new `app/services/studio/compile-template.server.ts` (ProductBase + Artwork + Customization + stage view → `TemplateConfig`) with exhaustive unit tests |

Exit: each pilot artwork has an independent config; compiled configs pass `parseTemplateConfig`.

### Phase 5: Review, Shopify listing, production manifest

Dependencies: Phases 2–4; D4, D5.

| Area | Files |
|---|---|
| Shopify service | new `app/services/studio/shopify-listing.server.ts` (promoted from `scripts/product-launch/setup-dev-products.ts`: staged uploads, `productSet` DRAFT, media wait, metafields, ownership marker, conflict check) |
| Models | new `app/models/studio/listings.server.ts` |
| Jobs | `studio_push_listing` |
| UI | `app.studio.artworks.$id.review.tsx` (gallery, stage, masters, zones, warnings, payload diff, Approve) |
| Production | `app/services/print.server.ts` / `render-job.server.ts`: `production_manifest` file for Studio templates; `app/services/order-metafield.server.ts` adds artwork id/version; `app/routes/app.designs.$id.tsx` shows manifest |
| App config | declare `[product.metafields.app.studio]` and `[product.metafields.app.fulfillment]` in `shopify.app.toml` (dev) — production toml only with a deploy approval |

Exit: three DRAFT listings on the dev store, approval recorded, test order produces a full manifest.

### Phase 6: Hawaiian pilot run

Dependencies: Phase 5, D2. Execute HAWAIIAN_SHIRT_PILOT.md §4 end to end; write `docs/typetees-studio/PILOT_REPORT.md`.

### Phase 7: Remaining five categories and Customizer enhancements

Per category: Product Base import (already seeded), mockup pack (cylinder for mug/tumbler, homography for phone/AirPods, flat + angled for stickers), one test artwork. Optional Customizer v3: multi-view stage and perspective preview (CUSTOMIZER_INTEGRATION.md §7). Production rollout of Studio only after D1 deploy and Ryan's approval.

## 2. Dependency graph

```
D1 ─────────────────────────────────────────────┐ (prod only)
P1 Foundation ─┬─> P2 Mockup engine ─┐           │
               └─> P3 Artwork ───────┼─> P4 Zones ─> P5 Review/Shopify ─> P6 Pilot ─> P7
D2 (assets) ──────> P2 real views ───┘                    ▲ D4, D5
```

P2 and P3 can run in parallel after P1.

## 3. Database migration plan

Summary (details in DATABASE_DESIGN.md §7): one additive migration in Phase 1, created and tested locally on PGlite, applied in tests per file, applied to production only through the existing pre-deploy `prisma migrate deploy` when Ryan approves a deploy, after a manual `pg_dump` (no Railway backups on the trial). Later phases add columns only if needed, each additive. No data migration; old designs keep `NULL` snapshots and render as today.

## 4. API contracts

Defined in CUSTOMIZER_INTEGRATION.md §3:

- Admin (Studio, `authenticate.admin`): `GET /app/studio/bases/:id`, `GET /app/studio/artworks/:id`, `GET /app/studio/artworks/:id/mockups`, `GET /app/studio/production/:designId`; actions on the same routes with `intent` (`validate`, `render`, `push`, `approve`, `retire`).
- Storefront (app proxy, unchanged): `POST /apps/typetees/designs`, `GET/POST /apps/typetees/designs/:id`, `POST /apps/typetees/uploads`, `GET /apps/typetees/fonts/:file`.
- Storefront (optional, later): `GET /apps/typetees/products/:productId/config`, `GET /apps/typetees/products/:productId/views`.
- Internal: `compileTemplate(artworkId)`, `buildProductionPackage(shop, designId)`, `renderMockupView(artworkId, viewId, sample?)`.

## 5. Shopify integration plan

- One artwork → one product. `productSet(synchronous: true)` with `status: DRAFT`, identifier by stored product id (never by handle alone after the first push).
- **Overwrite protection:**
  1. Handle collision on first push → refuse unless the existing product carries `$app:studio = { listingId }` matching this listing.
  2. Products without the marker (including the six launch drafts and everything already in the store) are never modified by Studio.
  3. Before each update, compare Shopify `product.updatedAt` with `shopifyUpdatedAt`; if changed outside Studio → status `conflict`, show diff, require explicit "overwrite" approval.
  4. Never change `status` to ACTIVE in the pilot; never touch ACTIVE products' variants/media without a fresh approval of the new payload hash.
  5. Dev-store guard like `setup-dev-products.ts` until Studio is approved for production.
- Variants: `ProductBaseVariant` → Shopify variant with SKU `TT-<CAT>-<ARTKEY>-<OPTION>`, `inventoryPolicy: CONTINUE`, untracked, cost and weight from the base; mapping saved in `ShopifyListing.variantMap`.
- Gallery: generated mockups in view order via staged uploads + `productCreateMedia` (wait for `READY`, fail on `FAILED`), mapping in `mediaMap`.
- Customization link: compiled config → `CustomizerTemplate(managedBy=studio, artworkId)` → `$app:customizer` metafield + `customizable` tag.
- Scopes: current `write_products` covers all of the above. Programmatic sales-channel publishing would need `write_publications` (new app version + re-approval): deferred.

## 6. Testing requirements

| Level | What |
|---|---|
| Unit (pure) | category list, base/view/zone parsers, verification labels, homography/mesh/cylinder/displacement math, compile mapping, `toStorefrontConfig` strips server fields, payload hashing |
| Model (PGlite) | unique/version constraints, cascade/restrict rules, listing state machine, snapshot written on save and frozen on order link, cleanup jobs ignore Studio files |
| Service | artwork validation on fixture files (low DPI, wrong aspect, CMYK, alpha), master building, mockup golden images, Shopify listing service with a mocked GraphQL client (create, update, collision, conflict, media FAILED) |
| Regression | pre-Studio design fixture renders byte-identical print files; webhook replay idempotency; tampered storefront save rejected |
| Route | Studio routes require admin auth and are hidden when `STUDIO_ENABLED` is off; signed URLs only |
| E2E (dev store) | pilot workflow §4 incl. Bogus Gateway order tagged `typetees-dev-test` |
| CI | all of the above inside `npm run check`; performance budget test for one 2048 px view |

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Unverified Hawaiian panel sizes | Misprints | Dev-only pilot; manifest warnings; base v2 after PrintDoors confirms |
| Zone mode not in production yet (D1) | Studio listings can't be personalized on prod | Merge/deploy zone mode first, separately approved |
| Template edits changing past orders | Wrong print files | Snapshot in Phase 1 before any Studio editing |
| Overwriting existing Shopify products | Lost merchant edits | Ownership marker, updatedAt conflict check, DRAFT-only, approval hash |
| Mockup asset licence/fit | Legal, visual quality | Licence recorded per pack; option B later |
| Pure-TS warp performance | Slow renders | Measure in Milestone 1; fallback OpenCV wasm |
| Worker RAM/CPU on Railway trial | Failed jobs, credit burn | One view per job, concurrency 1, render on demand only |
| No DB backups | Data loss | Manual `pg_dump` before migrations; Ryan's plan to upgrade when orders come |
| Masters currently public on Shopify CDN | IP exposure | Studio masters in private R2; later remove masters from the internal draft "artwork library" product |
| No roles in admin | Anyone with app access can approve | Record approver; consider an allow-list env of staff ids |
| Scope creep beyond 6 categories | Delay | Closed category list in code |

## 8. Cost considerations

| Item | Estimate | Notes |
|---|---|---|
| Railway compute | Small increase on the worker during renders | Existing plan; trial credit is the constraint, not Studio |
| Cloudflare R2 | ~4–10 MB per artwork (masters + mockups) → well under 1 GB for 100 artworks | R2 standard storage is cents per GB-month; no egress fees; within free tier at this scale (verify current R2 pricing before production) |
| Shopify | No added fees for media or draft products | Custom app, no App Store |
| Mockup assets | Licensed pack (option A) likely tens of USD per pack; photo shoot or 3D far more | UNVERIFIED until a pack is chosen |
| PrintDoors samples | Recommended before selling, cost per shirt ≈ $10.77 + shipping | Blocked on account |
| Dev time | see §9 | |

No new paid infrastructure is required.

## 9. Complexity estimate

| Phase | Complexity | Rough effort (focused dev days) |
|---|---|---|
| P1 Foundation | Medium | 3–4 |
| P2 Mockup engine + manager | High | 6–9 (plus asset prep per pack: 1–2 days for Hawaiian, manual) |
| P3 Artwork + validation | Medium | 4–5 |
| P4 Zone editor + compile | Medium | 3–4 |
| P5 Review + Shopify + manifest | Medium–High | 4–6 |
| P6 Pilot | Low–Medium | 2–3 |
| P7 Other 5 categories | Medium | 2–4 per category incl. assets |

Total to a working Hawaiian pilot: roughly 22–31 dev days. Estimates, not commitments.

## 10. Recommended first milestone

**Milestone 1: "Foundation + mockup engine proof" (dev only, ~5–7 days)**

1. Phase 1 migration, models and snapshot fix (protects existing orders before anything else).
2. Product Base Library (list/detail) with the Hawaiian base imported from `catalog.ts`, UNVERIFIED labels visible.
3. Mockup engine core (homography + mesh + mask + multiply shading) with golden tests, rendering the existing Tropical After Hours masters onto two Hawaiian views (flat-front and one model view). If licensed photos aren't available yet, use a code-drawn placeholder shirt to prove the pipeline, then swap the assets.
4. Timing/memory measurements and a short go/no-go note on pure-TS warps.

Why this first: it fixes the one correctness risk that affects live orders (snapshot), lays the tables everything else needs, and de-risks the hardest technical piece (garment mockups) before UI work.

Approval needed before any implementation starts.
