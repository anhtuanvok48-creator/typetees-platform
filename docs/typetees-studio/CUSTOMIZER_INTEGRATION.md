# Typetees Studio: Customizer integration

Status: PROPOSAL. The existing Customizer is not rebuilt; its storefront bundle, cart flow and webhooks stay as they are.

## 1. Principle: Studio compiles, the Customizer runs

The Customizer's runtime contract today is:

- `CustomizerTemplate.config` (server, full `TemplateConfig`)
- `$app:customizer` product metafield = `toStorefrontConfig(config)` (v2, public, read by the theme block)
- App proxy endpoints `/apps/typetees/{designs, designs/:id, uploads, fonts/:file}`
- Cart line properties `Design` (summary) and `_design_id`
- `orders/create` webhook → `linkDesignToOrder` → `render_design` job → `$app:print_files` order metafield

Studio keeps all of that. When an artwork is published, Studio **compiles** its data into a `TemplateConfig` and writes it to the `CustomizerTemplate` row of the artwork's Shopify product (with `managedBy = "studio"`, `artworkId`, `configVersion + 1`) and to the metafield. From the Customizer's point of view a Studio product is just a locked-artwork product with zones, the mode that already exists on `feat/first-six-products`.

### Compile mapping

| TemplateConfig field | Comes from |
|---|---|
| `areas[].id`, `label`, `widthIn`, `heightIn` | `PrintArea.key`, `label`, `widthMm/25.4`, `heightMm/25.4` |
| `areas[].artworkUrl` | Shopify CDN URL of the artwork's `role=preview` file (web resolution, ≤1600 px) |
| `areas[].artworkFileId` (**new, server-only**) | `ArtworkFile(role=master).fileId` in R2 |
| `areas[].mockupUrl`, `box` | Shopify CDN URL of the stage view render + `MockupView.stageBox` |
| `dpi` | `PrintArea.dpi` (one DPI per base; all areas share it today) |
| `zones` | active `CustomizationConfig.zones` |
| `requireDesign` | `CustomizationConfig.requireDesign` |
| `text.enabled`, `images.enabled` | `false` (locked artwork) |
| `enabled` | listing approved and zones present |

`toStorefrontConfig` must strip `artworkFileId` (and any future server-only field) so storage ids never reach the storefront.

## 2. Server-side trust rules

1. The storefront sends only `productId`, `variantId`, `fields` (zone values) and an optional `designId` + `token`. It never sends areas, sizes, DPI, artwork, fonts or coordinates; anything else in the body is ignored (already true: `parseZoneDesign` rebuilds the design from `template.zones` and field values).
2. The server resolves the template by `(shop, productId)` from the signed proxy request, never from the body.
3. Production specs (print areas, DPI, supplier view ids, variant codes, masters) are read only from the DB at render time.
4. The variant on the order line decides the supplier variant: `orders/create` line item `variant_id` → `ShopifyListing.variantMap` → `ProductBaseVariant.supplierVariantCode`. The `variantId` the browser sent at save time is informational only.
5. File access stays behind HMAC-signed URLs (`/files/:id?exp&sig`) or admin auth; R2 stays private.

## 3. API contracts

All storefront endpoints go through the Shopify app proxy (`/apps/typetees/*` → `/proxy/*`), are verified with `authenticate.public.appProxy`, and rate-limited as today. Admin endpoints use `authenticate.admin`.

### 3.1 Load a Product Base (admin, Studio)

`GET /app/studio/bases/:id` (React Router loader)

```jsonc
{
  "id": "pb_…", "key": "hawaiian-shirt-pd2254", "version": 1, "status": "draft",
  "category": "hawaiian_shirt", "name": "All-Over Print Hawaiian Shirt",
  "supplier": { "name": "PrintDoors", "productId": "2254", "code": "NE2IVD" },
  "specs": { "printMethod": { "value": "Sublimation, all-over", "status": "VERIFIED", "source": "printdoors.com/products/2254" } },
  "variants": [{ "id": "pbv_…", "options": ["L"], "supplierVariantCode": "97E2WP", "sizeId": "22", "colorId": "6", "cost": "10.77", "weightG": 245 }],
  "printAreas": [{ "key": "front", "label": "Front", "widthMm": 720, "heightMm": 866.8, "dpi": 150, "supplierViewId": "1",
                   "verification": { "widthMm": "UNVERIFIED", "heightMm": "UNVERIFIED" } }]
}
```

The storefront does **not** need a Product Base endpoint: the compiled metafield contains everything the Customizer uses.

### 3.2 Load an Artwork (admin, Studio)

`GET /app/studio/artworks/:id`

```jsonc
{
  "id": "art_…", "key": "tropical-after-hours", "version": 1, "status": "valid",
  "productBase": { "id": "pb_…", "version": 1 },
  "artworkType": "panel_set",
  "files": [{ "areaKey": "front", "role": "master", "widthPx": 4252, "heightPx": 5119, "dpi": 150,
              "colorSpace": "srgb", "hasAlpha": false, "previewUrl": "<signed 30 min>",
              "validation": { "dpi": "ok", "aspect": "ok", "messages": [] } }],
  "customization": { "version": 2, "status": "active", "zones": [ /* PersonalizationZone[] */ ] },
  "listing": { "status": "draft", "shopifyProductId": "gid://shopify/Product/…", "handle": "…" }
}
```

### 3.3 Load generated mockups

Admin: `GET /app/studio/artworks/:id/mockups` → `[{ viewKey, kind, status, url (signed), renderedAt, inputHash }]`.

Storefront: none needed. Gallery images are Shopify product media (rendered by the theme). If the Customizer later shows extra views, add:

`GET /apps/typetees/products/:productId/views` → `{ configVersion, views: [{ key, label, kind, imageUrl /* Shopify CDN */, stage?: { areaId, box } }] }`

Read-only, cacheable (`Cache-Control: public, max-age=300`), keyed by `configVersion`.

### 3.4 Load customization configuration

Storefront: unchanged, from the metafield (`zones` inside the v2 config). Optional explicit endpoint for debugging/future clients:

`GET /apps/typetees/products/:productId/config` → `toStorefrontConfig(template.config)` + `{ configVersion }`. Same data as the metafield; never includes server-only fields.

### 3.5 Save a customer design (unchanged contract)

`POST /apps/typetees/designs`

```jsonc
// request
{ "productId": "1234567890", "variantId": "4567", "design": { "version": 1, "areas": {}, "fields": { "initials": "JLR" } },
  "designId": null, "token": null }
// 201 response
{ "designId": "c…", "token": "<access token>", "summary": "Your initials: “JLR”",
  "properties": { "Design": "Your initials: “JLR”", "_design_id": "c…" } }
// 422 response
{ "error": "Fix the highlighted issues.", "errors": { "fields.initials": "Use at most 3 characters." } }
```

Server additions (no client change): store `artworkId`, `artworkVersion` from the template, and `templateSnapshot` = the compiled config used to validate this save.

### 3.6 Retrieve production configuration (admin / worker only)

`GET /app/studio/production/:designId` (admin) and the internal function `buildProductionPackage(shop, designId)` used by the render job:

```jsonc
{
  "designId": "c…", "orderName": "#1013", "lineItemId": "gid://shopify/LineItem/…",
  "supplier": { "name": "PrintDoors", "productId": "2254", "variantCode": "97E2WP", "sizeId": "22", "colorId": "6" },
  "artwork": { "id": "art_…", "version": 1 }, "templateConfigVersion": 7,
  "views": [
    { "supplierViewId": "1", "areaKey": "front", "source": "personalized", "fileId": "f…", "sha256": "…", "widthPx": 4252, "heightPx": 5119, "dpi": 150 },
    { "supplierViewId": "2", "areaKey": "back",  "source": "master",       "fileId": "f…", "sha256": "…" }
  ],
  "warnings": ["Print area sizes UNVERIFIED with supplier"]
}
```

Stored as a `StoredFile(kind=production_manifest, designId)` JSON next to the print PNG/PDF, so every order line has the full set of files, including the static panels the current job skips.

## 4. Changes needed in the existing code (small, server-side)

| File | Change | Behaviour for existing products |
|---|---|---|
| `app/customizer/schema.ts` | Optional `artworkFileId` on `PrintArea`; `toStorefrontConfig` strips it | None (field absent) |
| `app/models/designs.server.ts` | `saveDesign` writes `templateSnapshot`/artwork ids; `linkDesignToOrder` freezes the snapshot (and copies it on duplicate/copy) | Old designs keep `NULL` |
| `app/services/render-job.server.ts` | Use `templateSnapshot` when present; load artwork from `StoredFile` when `artworkFileId` set; write production manifest for Studio templates | Old designs: current behaviour (CDN artwork, current template) |
| `app/models/templates.server.ts` | `upsertTemplate` refuses to overwrite `managedBy="studio"` from the manual editor | Manual templates unchanged |
| `app/routes/app.templates.$id.tsx` | Read-only banner + link to Studio for Studio-managed templates | Manual templates unchanged |
| `app/services/order-metafield.server.ts` | Add `artworkId`, `artworkVersion` per design (additive JSON) | Old readers ignore new keys |

No change to `storefront/customizer/*`, the theme block, cart properties, `_design_id`, proxy routes, signed URLs or webhook routes in Phases 1–6.

## 5. Compatibility guarantees and tests

- Existing designs (no snapshot) render exactly as today: regression test with a stored pre-Studio design fixture.
- Existing orders: webhook replay test (same payload twice) still idempotent; copy-on-second-line keeps the snapshot.
- A tampered save (extra `areas`, other font, oversize text) is rejected or ignored: existing `zones.test.ts` cases plus a Studio-compiled template fixture.
- Editing a Studio artwork after an order does not change that order's print file: test renders before/after an edit and compares sha256.
- `toStorefrontConfig` never contains `artworkFileId`: unit test.

## 6. Publishing order of operations (keeps the storefront consistent)

1. Upload preview + stage + gallery images to Shopify (staged uploads → product media), wait until `READY`.
2. `productSet` as DRAFT with variants, SKUs, `$app:fulfillment`, `$app:studio` ownership marker.
3. Compile config → `CustomizerTemplate` (`managedBy=studio`) → `$app:customizer` metafield → `customizable` tag.
4. Admin reviews the draft in Shopify and Studio; approval records `approvedPayloadHash`.
5. Admin sets the product Active in Shopify (pilot). Studio observes and marks the listing `active`.

If step 3 fails after step 2, the product is still DRAFT, so shoppers never see a half-configured product.

## 7. Later Customizer enhancements (not in the pilot)

- Multi-view stage: switch between views in the customizer using 3.3's endpoint.
- Perspective-correct live preview: apply the view's homography/mesh in the browser with CSS `matrix3d` (homography) or a WebGL mesh; the server render stays authoritative.
- Personalized gallery image after save (server-rendered mockup of the customer's design, using the same engine as Studio, rendered on demand and cached).
