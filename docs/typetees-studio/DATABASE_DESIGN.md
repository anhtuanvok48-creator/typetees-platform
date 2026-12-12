# Typetees Studio: Database design proposal

Status: PROPOSAL. No schema was changed and no migration was run. Target: the existing Prisma schema (`apps/typetees-customizer/prisma/schema.prisma`, PostgreSQL).

## 1. Principles

1. **Additive only.** New tables plus nullable columns on existing ones. No renames, no drops, no backfill required. Existing designs and orders keep working with `NULL` in every new column.
2. **Reuse, don't duplicate.** Customer designs stay in `Design`, files in `StoredFile`, jobs in `Job`, the runtime customizer config in `CustomizerTemplate`. Studio adds authoring entities only.
3. **Shop-scoped.** Every Studio row carries `shop` like the existing models, so compliance (`shop/redact`) and multi-store dev/prod separation keep working.
4. **Immutable once used.** A Product Base, Mockup Template, Artwork or Customization Config that a live listing or an order depends on is never edited in place: a change creates a new version. Orders pin the version they were bought against.
5. **Category is a closed list.** `sticker | hawaiian_shirt | mug | tumbler | phone_case | airpods_case`. Validated in code (a TypeScript union + parser), stored as text so a migration is not needed to fix a typo, but nothing outside this list is accepted.
6. **JSON for shapes that vary by category, columns for anything we query or join on.** Matches the existing style (`config`, `document`, `payload` are JSON strings). New JSON columns use Prisma `Json` (Postgres `jsonb`) since the DB is Postgres everywhere now.
7. **Supplier facts carry a verification label.** Each spec value is `{ value, status: "VERIFIED" | "UNVERIFIED", source, checkedAt }` so the UI can show what still needs confirming and publishing can refuse UNVERIFIED production-critical fields if we choose.

## 2. Entity overview

```
ProductBase (versioned) ─┬─< ProductBaseVariant
                          ├─< PrintArea (production template per panel/side)
                          ├─< MockupTemplate (versioned) ─< MockupView ─< MockupLayer (JSON inside view)
                          └─< Artwork (versioned) ─┬─< ArtworkFile ──> StoredFile
                                                   ├─< CustomizationConfig (versioned)
                                                   ├─< GeneratedMockup ──> StoredFile
                                                   └── ShopifyListing (1:1) ──> CustomizerTemplate (existing)
Design (existing) ── + artworkId, artworkVersion, templateSnapshot
StoredFile (existing) ── + new kinds
StudioEvent (audit log: approvals, publishes)
```

## 3. Proposed Prisma models

Names in the brief map as follows: `product_base_id` → `ProductBase.id`, `mockup_template_id` → `MockupTemplate.id`, `artwork_id` → `Artwork.id`, `configuration_id` → `CustomizationConfig.id`, `generated_mockup_id` → `GeneratedMockup.id`.

### 3.1 Product Base

```prisma
// A reusable supplier blank, e.g. "PrintDoors 2254 Hawaiian shirt". One row per
// version; `key` groups the versions. Only one version per key is `active`.
model ProductBase {
  id                String   @id @default(cuid())
  shop              String
  key               String   // stable slug, e.g. "hawaiian-shirt-pd2254"
  version           Int      @default(1)
  status            String   @default("draft") // draft | active | retired
  category          String   // sticker | hawaiian_shirt | mug | tumbler | phone_case | airpods_case
  name              String
  supplier          String   // "PrintDoors" (free text; no supplier table until a second supplier exists)
  supplierProductId String   // "2254"
  supplierCode      String?  // "NE2IVD"
  supplierUrl       String?
  // Category-specific specs with verification labels: material, print method,
  // origin, shipping, care, garment measurements, mug capacity…
  specs             Json     @default("{}")
  optionNames       Json     @default("[]") // Shopify option names, e.g. ["Size"]
  notes             String   @default("")
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  variants          ProductBaseVariant[]
  printAreas        PrintArea[]
  mockupTemplates   MockupTemplate[]
  artworks          Artwork[]

  @@unique([shop, key, version])
  @@index([shop, category, status])
}

model ProductBaseVariant {
  id                 String      @id @default(cuid())
  productBaseId      String
  productBase        ProductBase @relation(fields: [productBaseId], references: [id], onDelete: Cascade)
  optionValues       Json        // ["L"]
  supplierSizeId     String?
  supplierColorId    String?
  supplierVariantCode String     // "97E2WP"
  cost               Decimal?    @db.Decimal(10, 2)
  costCurrency       String      @default("USD")
  weightG            Int?
  verification       Json        @default("{}") // per-field status/source
  sortOrder          Int         @default(0)
  enabled            Boolean     @default(true)

  @@unique([productBaseId, supplierVariantCode])
}

// Production template for one printable panel or side. This is the "verified
// supplier specification" production files are generated from. Mockups never
// feed back into it.
model PrintArea {
  id             String      @id @default(cuid())
  productBaseId  String
  productBase    ProductBase @relation(fields: [productBaseId], references: [id], onDelete: Cascade)
  key            String      // "front", "sleeve-left", "wrap"
  label          String
  supplierViewId String?     // PrintDoors view_id
  widthMm        Decimal     @db.Decimal(8, 2)
  heightMm       Decimal     @db.Decimal(8, 2)
  dpi            Int         // required output DPI
  bleedMm        Decimal?    @db.Decimal(6, 2)
  safeInsetMm    Decimal?    @db.Decimal(6, 2)
  // Optional supplier template image/PDF (cut lines, seams) stored in R2.
  templateFileId String?
  // Personalizable sub-regions allowed by production (e.g. chest badge box).
  constraints    Json        @default("{}")
  verification   Json        @default("{}") // e.g. { widthMm: {status:"UNVERIFIED", source:"PD canvas 720mm"} }
  sortOrder      Int         @default(0)

  @@unique([productBaseId, key])
}
```

Brief fields covered: product category, supplier, supplier product ID, specifications (`specs`), variant definitions (`ProductBaseVariant`), production template references (`PrintArea` + `templateFileId`), status, version.

### 3.2 Mockup Template

```prisma
// A reusable mockup pack for one Product Base version. Contains several views.
model MockupTemplate {
  id            String      @id @default(cuid())
  shop          String
  productBaseId String
  productBase   ProductBase @relation(fields: [productBaseId], references: [id], onDelete: Restrict)
  key           String      // "hawaiian-core-pack"
  version       Int         @default(1)
  name          String
  status        String      @default("draft") // draft | active | retired
  // Asset provenance and license (photographer, stock licence id, model release).
  license       Json        @default("{}")
  createdAt     DateTime    @default(now())
  updatedAt     DateTime    @updatedAt
  views         MockupView[]

  @@unique([shop, key, version])
}

model MockupView {
  id               String         @id @default(cuid())
  mockupTemplateId String
  mockupTemplate   MockupTemplate @relation(fields: [mockupTemplateId], references: [id], onDelete: Cascade)
  key              String         // "flat-front", "model-front"
  label            String
  kind             String         // flat_lay | front | back | angled | model | detail
  sortOrder        Int            @default(0)
  width            Int            // canvas px of the base photo
  height           Int
  baseImageFileId  String         // StoredFile (kind studio_mockup_base)
  overlayFileId    String?        // optional top layer (buttons, hands, hair) composited last
  // Ordered list of surface layers; each maps a PrintArea onto the photo.
  // See MOCKUP_RENDERING_DESIGN.md §4 for the schema.
  layers           Json
  output           Json           @default("{\"width\":2048,\"format\":\"jpeg\",\"quality\":88}")
  // When set, this view is the Customizer stage for `stageAreaKey`, with the
  // flat box used by the existing storefront preview.
  stageAreaKey     String?
  stageBox         Json?
  usedForGallery   Boolean        @default(true)

  @@unique([mockupTemplateId, key])
}
```

Brief fields covered: mockup views, blank image references, masks (inside `layers[].maskFileId`), placement configuration (`layers[].warp`), rendering configuration (`layers[].shading/displacement/blend`, `output`), version.

### 3.3 Artwork

```prisma
model Artwork {
  id                 String      @id @default(cuid())
  shop               String
  productBaseId      String      // pins a specific Product Base version
  productBase        ProductBase @relation(fields: [productBaseId], references: [id], onDelete: Restrict)
  key                String      // "tropical-after-hours"
  version            Int         @default(1)
  title              String
  // panel_set: one master per PrintArea (all-over print)
  // placed_graphic: one graphic placed into each area by a placement transform
  // pattern_tile: a seamless tile repeated across all areas
  artworkType        String
  status             String      @default("uploaded") // uploaded | validating | invalid | valid | approved | retired
  validation         Json        @default("{}") // summary of checks per area
  printProfile       Json        @default("{}") // colour space expected, DPI used, notes
  createdBy          String?     // staff user id when available
  createdAt          DateTime    @default(now())
  updatedAt          DateTime    @updatedAt
  files              ArtworkFile[]
  customizations     CustomizationConfig[]
  mockups            GeneratedMockup[]
  listing            ShopifyListing?

  @@unique([shop, key, version])
  @@index([shop, productBaseId, status])
}

model ArtworkFile {
  id           String  @id @default(cuid())
  artworkId    String
  artwork      Artwork @relation(fields: [artworkId], references: [id], onDelete: Cascade)
  areaKey      String? // PrintArea.key; null for a pattern tile that feeds all areas
  role         String  // original | master | preview
  fileId       String  // StoredFile
  widthPx      Int
  heightPx     Int
  dpi          Int?    // effective DPI at the area's physical size
  colorSpace   String? // srgb | cmyk | gray | unknown (from sharp metadata)
  hasAlpha     Boolean @default(false)
  sha256       String
  // placed_graphic / pattern_tile: { x, y, scale, rotation } or { tileMm, offsetMm }
  placement    Json    @default("{}")
  validation   Json    @default("{}") // { dpi: ok|warn|fail, aspect: ..., messages: [] }

  @@unique([artworkId, areaKey, role])
}
```

Brief fields covered: original artwork file (`role=original`), artwork type, dimensions, resolution, print profile, placement, validation status, version. `role=master` is the server-built production file at exact area pixels; `role=preview` is the ≤1600 px web copy pushed to Shopify for the customizer.

### 3.4 Customization Configuration

```prisma
model CustomizationConfig {
  id         String   @id @default(cuid())
  artworkId  String
  artwork    Artwork  @relation(fields: [artworkId], references: [id], onDelete: Cascade)
  version    Int      @default(1)
  status     String   @default("draft") // draft | active | retired
  // PersonalizationZone[] exactly as app/customizer/zones.ts defines it:
  // enabled zones, zone coordinates (box), editable fields (kind/options),
  // font configuration (font, color, min/max pt), text limits (maxLength,
  // uppercase), validation rules (required, ZONE_TEXT charset).
  zones      Json     @default("[]")
  requireDesign Boolean @default(true)
  createdAt  DateTime @default(now())

  @@unique([artworkId, version])
}
```

Deliberately reuses `PersonalizationZone` instead of inventing a second zone schema, so `parseZones` validates it and `buildZoneDesign` renders it. An artwork with no zones is a non-personalized listing (the Customizer block simply isn't enabled).

### 3.5 Generated Mockups

```prisma
model GeneratedMockup {
  id                    String   @id @default(cuid())
  shop                  String
  artworkId             String
  artwork               Artwork  @relation(fields: [artworkId], references: [id], onDelete: Cascade)
  mockupViewId          String   // pins the view (and so the template version)
  customizationVersion  Int?     // when rendered with sample personalization
  sampleValues          Json?    // e.g. { initials: "JLR" }
  status                String   @default("queued") // queued | rendering | done | failed
  fileId                String?  // StoredFile kind studio_mockup_render
  // Hash of every input (artwork file shas, view config, engine version), so
  // re-render only happens when something changed.
  inputHash             String
  error                 String?
  renderedAt            DateTime?
  createdAt             DateTime @default(now())

  @@unique([artworkId, mockupViewId, inputHash])
  @@index([shop, status])
}
```

Brief fields covered: artwork id, mockup template id (via the view), generated image reference, rendering status, version (`inputHash` + pinned versions; a re-render with new inputs creates a new row, old rows can be pruned).

### 3.6 Shopify Mapping

```prisma
model ShopifyListing {
  id                   String   @id @default(cuid())
  shop                 String
  artworkId            String   @unique
  artwork              Artwork  @relation(fields: [artworkId], references: [id], onDelete: Restrict)
  handle               String
  shopifyProductId     String?  // gid://shopify/Product/...
  // { [productBaseVariantId]: { variantId: gid, sku } }
  variantMap           Json     @default("{}")
  // { [generatedMockupId]: mediaGid } in gallery order
  mediaMap             Json     @default("{}")
  customizerTemplateId String?  @unique // existing CustomizerTemplate row
  // prepared   - built in DB, nothing on Shopify
  // draft      - pushed to Shopify as DRAFT
  // approved   - an admin approved this exact payload hash
  // active     - Shopify product is ACTIVE (set by a human in Shopify, observed by sync)
  // conflict   - Shopify product changed outside Studio, needs review
  // archived
  status               String   @default("prepared")
  payloadHash          String?  // hash of title/description/variants/media/config last pushed
  approvedPayloadHash  String?
  approvedBy           String?
  approvedAt           DateTime?
  lastSyncedAt         DateTime?
  shopifyUpdatedAt     DateTime? // product.updatedAt seen at last push (conflict detection)
  price                Decimal  @db.Decimal(10, 2)
  compareAtPrice       Decimal? @db.Decimal(10, 2)
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt

  @@unique([shop, handle])
}
```

Brief fields covered: artwork id, Shopify product id, Shopify variant ids, publication status. One artwork → one listing → one Shopify product (`artworkId @unique`).

### 3.7 Audit log

```prisma
model StudioEvent {
  id        String   @id @default(cuid())
  shop      String
  actor     String?  // staff user id / email if available, else "system"
  entity    String   // product_base | mockup_template | artwork | listing
  entityId  String
  action    String   // created | validated | approved | pushed_draft | conflict | retired
  details   Json     @default("{}")
  createdAt DateTime @default(now())

  @@index([shop, entity, entityId])
}
```

## 4. Changes to existing models (additive)

```prisma
model CustomizerTemplate {
  // existing fields unchanged …
  managedBy     String  @default("manual") // manual | studio
  artworkId     String? // Studio artwork that owns this template
  configVersion Int     @default(1)        // bumped on every compile/save
}

model Design {
  // existing fields unchanged …
  artworkId        String?
  artworkVersion   Int?
  // Compiled TemplateConfig (JSON string, server-only fields included) at the
  // moment the design was saved / linked to an order. The render job prefers it.
  templateSnapshot String?
}
```

`StoredFile.kind` gains: `studio_original`, `studio_master`, `studio_preview`, `studio_mask`, `studio_shading`, `studio_displacement`, `studio_mockup_base`, `studio_mockup_render`, `studio_template`, `production_manifest`. The column is already free text; only the `FileKind` union and `EXT` map change.

Why a snapshot string instead of a FK to a config version table: it covers manual (non-Studio) templates too, it's one nullable column, and it freezes exactly what was printed. Size is small (a few KB). The snapshot is written in `saveDesign` (draft) and re-written once in `linkDesignToOrder` (frozen from then on).

## 5. What is intentionally NOT added

- No second design or order table: customer designs remain `Design`; Shopify remains the order system of record.
- No supplier table: one supplier (PrintDoors). Add when a second appears.
- No Studio-specific file table: `StoredFile` plus typed FKs.
- No category table: closed list in code.
- No product option/price matrix per variant: one price per listing for the pilot (same as the launch catalog). Per-variant price overrides can be a `Json` on `ShopifyListing` later.

## 6. Versioning rules

| Entity | Editable while | New version when |
|---|---|---|
| ProductBase (+ variants, print areas) | `draft` | any change after it became `active` |
| MockupTemplate (+ views) | `draft` | any change after `active` (old generated mockups stay valid for old listings) |
| Artwork (+ files) | `uploaded`/`invalid`/`valid` | file replacement after `approved` |
| CustomizationConfig | `draft` | any change after `active` |
| CustomizerTemplate | always (compiled) | `configVersion` bumps on each compile; orders keep `Design.templateSnapshot` |

An Artwork pins one ProductBase *version*. Moving an artwork to a new base version is an explicit "rebase" action that re-validates files and re-renders mockups.

## 7. Migration plan

1. One migration `YYYYMMDDhhmmss_studio_foundation`: create the 9 new tables, add the 3 + 3 nullable/defaulted columns. Generated with `prisma migrate dev` against the local PGlite (`npm run db:dev`), reviewed as SQL, committed.
2. Tests: the PGlite test harness applies migrations per file; add model tests for unique constraints and cascade rules.
3. Production: migrations already run in the `web` pre-deploy step (`prisma migrate deploy`). Additive DDL on small tables; no lock risk worth noting. Only applied when Ryan approves a deploy.
4. Rollback: leave tables unused (`STUDIO_ENABLED=false`). A down-migration is not needed for additive columns; if required, drop the new tables and columns in a follow-up migration (no existing data depends on them).
5. Backfill: none required. Optional script imports the six launch products from `catalog.ts` as `draft` Product Bases on the **dev** store.
6. Backups: Railway is on the trial without backups. Take a manual `pg_dump` before the first production Studio migration.
