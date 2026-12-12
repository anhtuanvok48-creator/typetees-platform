# Typetees Studio: database schema report (Milestone 2)

Branch `feat/studio-mockup-engine`. The migration was tried only on throwaway PGlite test databases and on the local dev database (`127.0.0.1:5433`). Nothing was pushed, merged or deployed, and production, Shopify, the theme, R2 and PrintDoors were not touched.

## Summary

- **One additive migration:** `20261212150000_studio_foundation`. It adds 12 new tables, 5 nullable columns on 2 existing tables (Design, CustomizerTemplate), one index on `StoredFile`, and 12 database triggers that enforce immutability.
- **No existing table, column or row is changed or removed.** Design, StoredFile, Job and CustomizerTemplate are reused rather than duplicated.
- **There was no snapshot mechanism before this milestone.** The render job read the live template config (`readTemplateConfig(design.template.config)`), so editing a template after an order changed that order's print files.

  Now, every design save stores a content-addressed, immutable `TemplateSnapshot`, and every order line gets a frozen `orderManifest`. The render job prints from the snapshot. Designs created before this change keep rendering from the live template, exactly as before.
- **Immutability is enforced in PostgreSQL, not only in app code:**
  - locked versions and their children cannot be edited or deleted;
  - snapshots cannot be updated;
  - ordered designs cannot change their content.
- **Tests** (migration up/down tests ran on isolated in-memory databases; see §6 for the dev DB run and its deviation):
  - 19 new tests;
  - `npm run check` passes with 21 test files and 181 tests;
  - up → down → up on the local dev DB left the existing rows byte-identical (JSON export sha `58eb7fe0ca32ab42` before and after each step).

## 1. What already existed (audited first)

| Area | Existing | Used for Studio |
|---|---|---|
| Customer design | `Design` (document JSON, order link, status draft→ordered→printed/cancelled, copy-per-line on reorder) | **Reused** as the Customer Design, with 3 new nullable columns |
| Runtime customizer config | `CustomizerTemplate.config` (TemplateConfig JSON, mirrored to a metafield) | **Reused**: Studio compiles into it. 2 new nullable columns link it to an artwork version and map variants |
| Files | `StoredFile` (R2/local key, sha256, kind, optional designId), private bucket, signed URLs | **Reused** for every Studio file (new `kind` values). One new index |
| Production artifacts | `StoredFile` kinds `print_png` / `print_pdf` (+ review `mockup`), owned by a Design, replaced on re-render | **Unchanged**. Now reproducible from the design's snapshot and manifest |
| Jobs | `Job` (Postgres queue, dedupe key) | **Reused** later for `render_mockup`. No change now |
| Zones | `PersonalizationZone` + `parseZones` (app/customizer/zones.ts) | **Reused**: zone rows store this exact shape |
| Snapshots | none | **New** (see §5) |
| Migrations | one Postgres baseline, PGlite test harness applying `migration.sql` files | New migration in the same style. Tests use the same harness |

## 2. Relationship diagram

```mermaid
erDiagram
  ProductBase ||--o{ ProductBaseVariant : "variants"
  ProductBase ||--o{ ProductionTemplate : "print specs per area"
  ProductBase ||--o{ MockupTemplate : "mockup packs (RESTRICT)"
  ProductBase ||--o{ ArtworkVersion : "pinned by (RESTRICT)"
  MockupTemplate ||--o{ MockupTemplateView : "views"
  MockupTemplateView ||--o{ MockupViewAsset : "asset keys"
  MockupViewAsset }o--|| StoredFile : "file (RESTRICT, shared by sha)"
  Artwork ||--o{ ArtworkVersion : "versions"
  ArtworkVersion ||--o{ ArtworkLayer : "layers + transforms"
  ArtworkLayer }o--|| StoredFile : "file (RESTRICT)"
  CustomizationProfile ||--o{ CustomizationZone : "zones"
  CustomizationProfile ||--o{ ArtworkVersion : "used by (RESTRICT)"
  ArtworkVersion ||--o{ GeneratedMockup : "renders"
  MockupTemplateView ||--o{ GeneratedMockup : "renders"
  ProductBaseVariant ||--o{ GeneratedMockup : "colour variant"
  GeneratedMockup }o--o| StoredFile : "studio_mockup_render"
  ProductionTemplate }o--o| StoredFile : "supplier template file"
  ArtworkVersion ||--o{ CustomizerTemplate : "compiled into (existing)"
  CustomizerTemplate ||--o{ Design : "existing"
  TemplateSnapshot ||--o{ Design : "frozen template (RESTRICT)"
  Design ||--o{ StoredFile : "uploads + production artifacts (existing)"
```

The eight concepts stay separate:

| Concept | Where it lives |
|---|---|
| Product Base | `ProductBase` + `ProductBaseVariant` |
| Production Template | `ProductionTemplate` |
| Mockup Template | `MockupTemplate` + `MockupTemplateView` + `MockupViewAsset` |
| Artwork | `Artwork` + `ArtworkVersion` + `ArtworkLayer` |
| Customization Profile | `CustomizationProfile` + `CustomizationZone` |
| Customer Design | `Design` |
| Generated Mockup | `GeneratedMockup` → `StoredFile` (kind `studio_mockup_render`) |
| Production Artifact | `StoredFile` (kind `print_png` / `print_pdf`) owned by `Design` |

The mockup renderer and the production renderer do not share file records:
- Mockup outputs are only referenced by `GeneratedMockup` and never have a `designId`.
- Production outputs are only owned by `Design`.
- Each kind has its own storage prefix (`{shop}/studio_mockup_render/…` versus `{shop}/print_png/…`).
- Production templates never point at mockup files.

## 3. Tables

### New tables (12)

| Table | Purpose | Key constraints |
|---|---|---|
| `ProductBase` | Supplier blank at one version (category, supplier ids, specs with verification labels) | `@@unique([shop, key, version])`, index `(shop, category, status)` |
| `ProductBaseVariant` | Variant of a base version (options, supplier code, cost, mockup colours such as `{handle, inside}`) | `@@unique([productBaseId, key])`, `@@unique([productBaseId, supplierVariantCode])`, cascade from base |
| `ProductionTemplate` | Verified print spec per area of a base version (mm, DPI, bleed, safe inset, wraps, supplier view id, optional supplier template file) | `@@unique([productBaseId, areaKey])`, file RESTRICT |
| `MockupTemplate` | Mockup pack version for one base version, with licence/provenance | `@@unique([shop, key, version])`, base RESTRICT |
| `MockupTemplateView` | One view: the engine's `MockupViewConfig` JSON + its sha | `@@unique([mockupTemplateId, key])` |
| `MockupViewAsset` | Asset key in the view config (`uv.bin`, `shading.png`…) → `StoredFile` | `@@unique([viewId, assetKey])`, file RESTRICT |
| `Artwork` | Design line identity (one Shopify listing later) | `@@unique([shop, key])` |
| `ArtworkVersion` | Content version: pins one base version and, optionally, one profile version | `@@unique([artworkId, version])`, base/profile RESTRICT |
| `ArtworkLayer` | Image per area with transform (x, y centre fractions, scale, rotation, opacity, blend, z-order) | `@@unique([artworkVersionId, areaKey, key])`, file RESTRICT |
| `CustomizationProfile` | Personalization rules at one version, reusable across artworks | `@@unique([shop, key, version])` |
| `CustomizationZone` | One zone; `definition` is a `PersonalizationZone` | `@@unique([profileId, key])` |
| `GeneratedMockup` | Render of artwork version × view × variant × side × sample inputs | `@@unique([shop, inputHash])`; cascade from artwork version, view, variant; file RESTRICT |
| `TemplateSnapshot` | Immutable, content-addressed template copy shared by designs | `@@unique([shop, sha256])`, UPDATE rejected |

The brief's 11 groups map onto these as follows:
- "Template Versions" are the version rows themselves (base, mockup template, artwork version, profile).
- "Snapshots" are `TemplateSnapshot` plus `Design.orderManifest`.

### Additive changes to existing tables

| Table | Change | Why |
|---|---|---|
| `Design` | `templateSnapshotId` (FK, RESTRICT), `orderManifest` (JSONB), `frozenAt`; index on `templateSnapshotId`; trigger `Design_guard_ordered` | Order snapshot. All nullable: old rows stay valid |
| `CustomizerTemplate` | `artworkVersionId` (FK, RESTRICT), `studioVariantMap` (JSONB); index | Link the runtime config to the Studio version it was compiled from. Manual templates leave them NULL |
| `StoredFile` | index `(shop, sha256)`; new kind values (`studio_artwork`, `studio_mockup_asset`, `studio_mockup_render`, `studio_production_template`) | Store each Studio asset once (`storeStudioFile` reuses a row with the same shop/kind/sha/size). `kind` is already free text |

Every new table has `createdAt`, and `updatedAt` where its rows change; `TemplateSnapshot` never changes, so it has `createdAt` only. Version rows have `status` and `lockedAt`. No binary data is stored in the database: files are R2/local objects referenced by `StoredFile.storageKey` together with their `sha256`.

### Delete behaviour

- Children cascade from their parent: variants, production templates, views, assets, layers and zones.
- A base that templates or artworks use cannot be deleted (RESTRICT).
- A stored file that any Studio row uses cannot be deleted (RESTRICT).
- Generated mockups are derived data and cascade.
- Locked rows cannot be deleted at all (trigger).
- `shop/redact` still removes everything. It runs `deleteStudioDataForShop` first, inside a transaction that sets the purge flag the triggers honour, then removes unused snapshots after the designs.

## 4. Versioning

| Entity | Editable while | Locked when | After lock |
|---|---|---|---|
| ProductBase (+ variants, production templates) | `lockedAt IS NULL` | activated | only `status` may change (not back to draft); new version = new row with the same `key` |
| MockupTemplate (+ views, assets) | same | activated | same; old generated mockups keep pointing at the old view |
| ArtworkVersion (+ layers) | same | approved | same; new `version` row under the same `Artwork` |
| CustomizationProfile (+ zones) | same | activated | same |

The triggers (`studio_guard_locked_version`, `studio_guard_locked_child`, `studio_guard_view_asset`) do the following:
- They compare the row as JSONB, ignoring `status` and `updatedAt`, so a column added later is protected automatically.
- They reject inserting, updating or deleting a child of a locked parent.
- They reject unsetting `lockedAt`.

Errors use SQLSTATE `P0001` with a `studio:` message.

## 5. Snapshot strategy (order safety)

### Template snapshot, written on every draft save

`saveDesign` builds a payload from the **exact config the design was validated against**. The payload contains:
- `schemaVersion`
- `renderer.print = PRINT_RENDERER_VERSION` (new constant in print.server.ts)
- `customizerTemplate { id, productId, config }`, the full TemplateConfig including server-only fields
- for Studio templates, `studio`, which holds:
  - the product base version with its variants and production templates (mm values as exact decimal strings);
  - the artwork version, with every layer's transform and file reference `{id, storageKey, sha256, mimeType, width, height, bytes}`;
  - the customization profile version with its zone definitions;
  - the variant map.

The payload is serialised as canonical JSON (sorted keys) and hashed. If a snapshot with the same `(shop, sha256)` exists, it is reused, so a thousand designs on one template version share one row. Snapshot rows can never be updated.

### Order manifest, written once per order line

`linkDesignToOrder`, and the reorder copy it creates, write:
- `templateSnapshotId` and `templateSnapshotSha256`
- `documentSha256` (the customer inputs: text, fonts, colours, position, scale, rotation, upload placement)
- `uploads[]` with each upload's `id`, `sha256`, `storageKey` and size
- `shopifyVariantId` and `productBaseVariantId`
- `rendererVersion`
- `frozenAt`

A draft saved before this change gets a snapshot of the template as it is at order time.

### Database guarantee

`Design_guard_ordered` rejects, on any design with an `orderId`, changes to:
- `document`, `productId`, `variantId`, `templateId`, `orderId` and `lineItemId`;
- and, once set, `templateSnapshotId`, `orderManifest` and `frozenAt`.

Status changes (printed/cancelled), customer unlinking (`customers/redact`) and order-name updates still work. All existing flows passed unchanged.

### Read side

`renderDesignJob` now calls `printConfigFor(design)`, which uses the snapshot's config when one exists and otherwise the live template. Verified by test: change a template's DPI from 150 to 300 after an order, regenerate, and the print PNG has the same size and the same sha256 as before.

### Existing orders

Designs ordered before this migration have no snapshot. They keep rendering from the live template, which is today's behaviour, and their content is now protected by the trigger. A best-effort backfill is possible, but it would freeze **today's** config rather than the config at order time, so I did not run one.

## 6. Migration files

`apps/typetees-customizer/prisma/migrations/20261212150000_studio_foundation/`:

- **`migration.sql`** (542 lines). It was generated with `prisma migrate diff` from the previous schema to the new one, then the trigger section was appended.
  - It contains only `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE … ADD COLUMN` (nullable) or `ADD CONSTRAINT … FOREIGN KEY`, `CREATE FUNCTION` and `CREATE TRIGGER`.
  - There are no drops, type changes or data updates; a test checks this.
- **`down.sql`.** Rollback, not run by Prisma. Run it by hand after a backup:
  ```bash
  npx prisma db execute --file prisma/migrations/20261212150000_studio_foundation/down.sql --schema prisma/schema.prisma
  ```
  It drops only what the migration added and removes the migration's row from `_prisma_migrations`, so `prisma migrate deploy` can re-apply it. (`prisma migrate resolve --rolled-back` refuses migrations that applied successfully; I found this while testing on the dev DB, and down.sql handles it.)

### Migration execution targets

Ryan's additional database safety requirements arrived after this run. This section checks the run against them. No credentials are printed: the user and password are masked.

| Target | How it was identified | Isolated? | What ran |
|---|---|---|---|
| In-memory PGlite, one per test file (`app/test/test-db.ts`) and one per case in `migrations.test.ts` | Created inside the test process, with no file or network address. The drift check reaches it through a socket on `127.0.0.1` with a random port | **Yes.** It is thrown away after each run | All tests, including up → down → up and the drift check |
| Local dev DB: `postgresql://***@127.0.0.1:5433/postgres` | `DATABASE_URL` in `apps/typetees-customizer/.env` (no `DATABASE_URL` in the shell environment). Port 5433 is served by the local process `pglite-server --db=.data/dev-postgres` (PGlite 0.6.3, PostgreSQL 19 on wasm32), and the data lives in the git-ignored folder `.data/dev-postgres`. The scripts refused to run unless the URL pointed at `127.0.0.1:5433` | Local only, not reachable from outside this Mac. **However, it is the shared dev DB for shop `typetees-development.myshopify.com`. It holds 3 ordered and 2 cancelled test-order designs and 4 drafts** | `prisma migrate deploy` → down.sql → `migrate deploy`. It is left migrated |
| `.data/prodtest-postgres` | Not touched (last modified 2026-12-12 08:20, before this milestone) | | Nothing |
| Production (Railway) | Never connected to: no production URL exists on this machine (only the `${{postgres.DATABASE_URL}}` placeholder in `.env.production.example`) | | Nothing |

**Deviation from requirement 4.** The dev DB run used a shared development database that contains test orders, without explicit approval. Under the new rules, only the isolated in-memory databases above should have been used.

**What happened to that data.** A JSON export of every existing table (1 session, 8 templates, 9 designs, 23 files, 25 jobs) was byte-identical before the run, after up, after down and after the second up.

**What is different on the dev DB now:**
- the new empty Studio tables;
- empty snapshot columns on the 9 designs;
- the triggers, which block content edits to the 5 ordered or cancelled test designs. Status changes still work.

**Backups**, kept in git-ignored `apps/typetees-customizer/.data/backups/`:
- `dev-before-studio-foundation.json`: the logical export.
- `dev-postgres-before-studio-foundation/`: a file copy of the data folder. It was taken while the server was running, so treat the JSON export as the reliable one.

**Decision (Ryan, 2026-12-12 16:03 UTC): keep the dev DB migrated.** Before deciding, the rollback pre-checks were run:
- The target was verified.
- down.sql only removes what Milestone 2 added.
- All Studio tables were empty, and all new columns were NULL.
- The backup matched apart from 2 new `cleanup_uploads` jobs.

The rollback was stopped because Ryan's running `shopify app dev` held connections to the DB and needs the new columns. A fresh backup was taken at `.data/backups/dev-before-rollback-20261212.json`.

### Production

When you approve a deploy:
1. Take a manual `pg_dump` (Railway has no backups on the trial).
2. The existing pre-deploy `prisma migrate deploy` applies the migration.

The DDL is additive and the tables are small, so lock risk is low.

## 7. Code changes outside the schema (minimal, all tested)

| File | Change |
|---|---|
| `app/models/snapshots.server.ts` (new) | Payload builder, canonical JSON + sha, `ensureTemplateSnapshot` (dedupe, concurrency-safe), `printConfigFor`, `buildOrderManifest` |
| `app/models/studio.server.ts` (new) | `deleteStudioDataForShop` (purge transaction), `deleteUnusedTemplateSnapshots` |
| `app/models/designs.server.ts` | Snapshot on save; freeze on order link (and reorder copies); duplicates keep the snapshot id |
| `app/services/render-job.server.ts` | Uses `printConfigFor` |
| `app/services/print.server.ts` | `PRINT_RENDERER_VERSION` constant |
| `app/models/files.server.ts` | Studio file kinds, `storeStudioFile` (dedupe by checksum), webp/bin extensions |
| `app/routes/webhooks.compliance.tsx` | `shop/redact` deletes Studio data first and snapshots last |
| `app/test/harness.ts` | Purges Studio rows and snapshots between tests |

No admin UI, mockup worker job, R2 change or PrintDoors integration was added.

## 8. Tests

**`app/models/studio-schema.test.ts`: 16 tests**

- Product base and variants:
  - unique keys per version;
  - draft cascade;
  - RESTRICT when the base is in use;
  - locked base, variants and production templates are frozen;
  - status may move to retired but not back to draft.
- One base used by many artworks.
- Artwork versioning:
  - a locked version and its layers reject update, insert and delete;
  - deleting the artwork is blocked;
  - duplicate version numbers are rejected;
  - v2 gets new layers and transforms while v1 is untouched;
  - a file in use cannot be deleted.
- Mockup template versioning: locked views and assets are frozen; v2 reuses the identical asset file (`reused: true`, one stored row).
- Customization profile: zones pass the existing `parseTemplateConfig` / `parseZones`; duplicate zone keys are rejected; locked zones are frozen.
- Generated mockups:
  - linked to artwork version, view (template v1) and variant;
  - the file is a `studio_mockup_render` with no `designId`;
  - duplicate input hashes are rejected;
  - the file cannot be deleted while referenced;
  - deleting a draft version cascades its mockups.
- Snapshots:
  - the payload holds the base, production template (decimal mm), artwork layer file sha and key, zones and renderer version;
  - identical content reuses one row;
  - an update is rejected;
  - a referenced snapshot cannot be deleted.
- Orders:
  - the manifest holds the snapshot id and sha, document sha, upload sha and key, Shopify variant, base variant and renderer version;
  - document, variant, manifest, snapshot and order-id changes are rejected;
  - status changes and customer redact still work.
- Old orders unaffected:
  - after a template edit (DPI 150 → 300), the re-render of an existing order is byte-identical;
  - a pre-migration ordered design (no snapshot) renders from the live template as before and is now protected.
- Reorder copies share the snapshot and get their own manifest.
- `shop/redact` removes locked Studio rows, snapshots, designs, files and stored bytes.

**`app/test/migrations.test.ts`: 3 tests**

- The migration is additive (statement scan).
- Baseline + legacy rows → up (rows unchanged, new columns NULL, 12 triggers) → down.sql (catalog identical to baseline: columns, indexes, constraints, triggers and functions; rows unchanged) → up again (identical).
- `prisma migrate diff --from-url <migrated DB> --to-schema-datamodel schema.prisma --exit-code` reports no difference. I also checked that it does flag a difference (exit 2) on a baseline-only database, so the check isn't vacuous.

**Results**

| Run | Result |
|---|---|
| Studio tests | 19 of 19 |
| All app tests | 181 of 181 in 21 files, including the 162 that existed before; the order journey, webhooks, cleanup and compliance tests are unchanged and passing |
| `npm run check` | Exit 0: ds:check, prisma validate, typecheck, lint, tests, build, theme check (70 files) and extension check (4 files) |

## 9. Remaining risks and notes

1. **Deleting a customizer template still cascades to its designs, ordered ones included.** This is existing behaviour (`Design.template` uses `onDelete: Cascade`, and `deleteTemplate` exists). The new trigger does not block deletes, because `shop/redact` needs them. I recommend that the admin UI refuse to delete templates with orders. Changing the FK would change existing behaviour, so I did not.
2. **Manual templates reference locked artwork by Shopify CDN URL.** The snapshot freezes the URL but cannot checksum the bytes. Studio templates store artwork in `StoredFile` with a sha256, and the snapshot records it. The render job does not yet read Studio layers, because the compile step (artwork version → TemplateConfig with file ids) is the next milestone.
3. **Prisma does not model triggers or functions.** `prisma migrate dev` / `diff` ignore them (verified: the drift check is clean), but `prisma db push` would not create them. Keep using migrations only.
4. **Any code with database access can set the purge flag (`typetees.studio_purge`).** Only `deleteStudioDataForShop` sets it, and only for one transaction.
5. **Ordered designs are immutable.** Admin corrections must go through a copy, as the existing "edit a copy" flow already does.
6. **Snapshots accumulate,** one row per distinct template content. They are small (a few KB) and deduplicated. `deleteUnusedTemplateSnapshots` exists for a later retention job.
7. **The mm-to-pixel mapping and the mug visible-half convention are still unverified against a PrintDoors proof.** The schema stores them as data (ProductionTemplate and the view config), so they can be corrected by a new version.
8. **Production has not been migrated.** That needs your go-ahead, plus a `pg_dump` first.

## 10. Recommendation for the next milestone

Wire the Studio pieces into a working path:
1. A compile step: an approved ArtworkVersion + ProductionTemplates + Profile become a `CustomizerTemplate.config`, with artwork file ids, so the render job reads Studio files from R2 instead of CDN URLs.
2. A `render_mockup` job that fills `GeneratedMockup` (one view per job, concurrency 1).
3. The Studio admin pages.

Before either the UI or the worker, an import script can create the six launch products as draft Product Bases on the dev store.
