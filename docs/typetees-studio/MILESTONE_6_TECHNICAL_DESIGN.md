# Milestone 6: Applying artwork to Shopify — technical design

Status: **REVISION 5 (implementation baseline), 2026-12-14.** Revisions 2–4 and amendments A1–A5 are approved. Revision 5 adds the V1 evidence and the implementation decisions (§12). It does not change any approved decision.
Base: branch `feat/studio-mockup-engine` at `a7b3257`. Date: 2026-12-13.

**Revision 2** adds Ryan's review requirements R1–R8 (2026-12-13):

| # | Requirement | Where |
|---|---|---|
| R1 | Adopt Daily Mood Club Mug only after a full pre-adoption check and backup | §3.7 |
| R2 | `products/update` webhook in Phase 6.4; marks conflict, never syncs back | §3.6, Phase 6.4 |
| R3 | Keep existing SKUs when adopting; check SKU uniqueness before every variant write | §3.8 |
| R4 | Full audit in `ApplicationEvent`, no secrets | §5.1 |
| R5 | Recovery for partial failures between Shopify writes and DB transactions | §4.2 |
| R6 | Studio-managed templates protected in the Products editor | §5.2, Phase 6.3 |
| R7 | Tests proving a version update doesn't change print files of existing orders | §7.7 (T-ORD) |
| R8 | All M6 Shopify writes and deletions restricted to the dev store | §5.3 |

Everything marked **(verified)** was read in the source at that commit or checked in the dev database (read only).
Everything marked **(Shopify docs)** comes from shopify.dev (links at the end). **(UNVERIFIED)** marks the things still to prove in the dev store before building on them.

---

## 0. Summary

Most of Milestone 6 already exists in pieces. The job is to connect them safely, not to invent a new model.

- **The runtime contract is already there.** `CustomizerTemplate` (one row per Shopify product) plus the `$app:customizer` product metafield is what the storefront Customizer, design saving, order webhooks and print rendering use. Studio products must keep using it.
- **The apply step already exists in the DB layer.** Milestone 3 added `applyArtworkVersionToTemplate()` (`app/models/studio.server.ts`). It compiles an approved, locked artwork version into a template's config and records `artworkVersionId` and `studioVariantMap`. It has tests, but no UI, no Shopify write and no history.
- **Shopify product creation has already been proven by a script.** `scripts/product-launch/setup-dev-products.ts` creates DRAFT products with `productSet` and uploads media with staged uploads. It refuses non-DRAFT products and refuses any store except the dev store. It has no ownership marker and no history, and it matches products by handle.
- **Orders are already protected from later changes.** Every design saves a content-addressed `TemplateSnapshot`, frozen when the order arrives. Re-applying artwork to a product therefore can't change the print file of an existing order (Milestone 2/3 tests).

**What Milestone 6 adds:**
1. One new table that records "artwork X is applied to Shopify product Y", plus an append-only history table.
2. A guarded apply pipeline that runs as a background job.
3. An ownership marker on the Shopify product.
4. A Studio UI to prepare, preview, apply and see history.

**Recommendation:** no metaobjects for now. Keep the existing metafield, add one small app-owned marker metafield, and put the mockups in product media.

---

## 1. Existing architecture (verified)

### 1.1 Data model

| Model | Role | Notes for Milestone 6 |
|---|---|---|
| `ProductBase` (+ `ProductBaseVariant`, `ProductionTemplate`) | A supplier blank at one version. Variants carry option values, supplier code, cost, weight and mockup colours. Production templates hold the print spec per area. | Versioned and locked (DB triggers). `optionNames` and `optionValues` are already shaped for Shopify options. |
| `MockupTemplate` (+ `MockupTemplateView`, `MockupViewAsset`) | A photo pack for one base version. Views have `usedForGallery` and `sortOrder`. | `usedForGallery` + `sortOrder` define the Shopify gallery order. |
| `Artwork` → `ArtworkVersion` (+ `ArtworkLayer`) | A design line, then its immutable versions. **A version pins exactly one `productBaseId`** and, optionally, one `CustomizationProfile`. | `@@unique([artworkId, version])`: version numbers belong to the artwork, not to a base. |
| `CustomizationProfile` (+ `CustomizationZone`) | Personalization zones, reusable across artworks. | Compiled into `TemplateConfig.zones`. |
| `GeneratedMockup` | Render of version × view × variant × side × sample, deduplicated by `inputHash`. Files are kind `studio_mockup_render` in private storage. | These are the gallery source. They are not public yet. |
| `CustomizerTemplate` | **One per Shopify product** (`@@unique([shop, productId])`). `config` is a JSON `TemplateConfig`. Nullable `artworkVersionId` and `studioVariantMap` were added in M2. | The only link from Shopify product to Studio today. |
| `Design`, `TemplateSnapshot` | Customer designs; immutable snapshot of the template and Studio versions. | Guarantees old orders keep their artwork. |
| `Job` | Durable queue with `dedupeKey @unique`, retries and an in-app worker. | Reused for the apply job. |
| `StoredFile` | All bytes, with sha256 and a shop-scoped kind. | Masters stay private. |

**Not present in the schema (verified):** the `ShopifyListing` and `StudioEvent` models proposed in `DATABASE_DESIGN.md` §3.6–3.7 were never built. Neither were `managedBy` and `configVersion` on `CustomizerTemplate`.

### 1.2 Existing Shopify integration (verified)

- **Scopes:** `write_products, write_orders, read_orders, write_app_proxy`. There is no `write_files`, `write_metaobjects` or `write_publications`.
- **API version:** `2026-07` (`ApiVersion.July26`). Offline tokens only.
- **Declared metafields:**
  - `product.$app:customizer` (json; admin `merchant_read`, storefront `public_read`) holds `toStorefrontConfig(config)`. Studio file references are stripped from it (`artworkFileId` is deleted).
  - `order.$app:print_files`.
  - The script also writes an undeclared `$app:fulfillment` product metafield (supplier map).
- **Helpers in `app/models/templates.server.ts`:** `syncTemplateMetafield`, `clearTemplateMetafield`, `syncCustomizableTag`, and a `gql()` wrapper that throws on `userErrors`.
- **Background Admin API access:** the worker already calls `unauthenticated.admin(shop)` for `sync_order_metafield`. An apply job can do the same.
- **Webhooks:** app/uninstalled, scopes_update, orders/create, orders/cancelled, refunds/create and compliance. **There is no `products/update` or `products/delete` subscription**, so the app currently can't notice that a product was edited or deleted in Shopify.
- **Manual template editor** (`app.templates.$id.tsx`): it can edit any template, including one that Studio compiled. It saves the client's config as is, without checking `artworkVersionId`. Its "delete" removes the template, and `Design.template` uses `onDelete: Cascade`.

### 1.3 Previous Customizer work (verified)

- **Locked artwork with zones:** when `zones.length > 0`, free text and image uploads are forced off (`parseTemplateConfig`). The storefront previews `area.artworkUrl`, a public https URL. Print uses `artworkFileId` + `artworkSha256` from private storage, checked by checksum (M3, `render-job.server.ts`).
- **The 6 launch products** (including **"Daily Mood Club Mug"**, `gid://shopify/Product/15626739679604`) were created as DRAFTs by the script. They have manual `CustomizerTemplate` rows with `artworkVersionId = null` and 0 designs (dev DB, verified).
- **Known finding F3** (`ARCHITECTURE_AUDIT.md`): launch print masters are public Shopify CDN media of an internal "artwork library" draft product. Studio already stopped printing from those URLs (M3), but the storefront `artworkUrl` still points there for the launch products.

### 1.4 Reusable components

| Component | Reuse |
|---|---|
| `applyArtworkVersionToTemplate` + `compileTemplateConfig` | As is: the DB half of "apply". |
| `syncTemplateMetafield`, `syncCustomizableTag`, `gql()` | As is. |
| `setup-dev-products.ts` (`productSet` DRAFT, staged upload, media wait, non-DRAFT refusal, dev-store guard) | Promote into `app/services/studio/shopify-product.server.ts`. Add the ownership marker and change matching to use the stored product id. |
| `requestMockups` / `GeneratedMockup` / signed `/files/:id` | Gallery source and admin preview. |
| `TemplateSnapshot` / order manifest | Unchanged. This is already the order-safety guarantee. |
| `Job` queue + `dedupeKey` | Apply job, one at a time per product. |
| `canonicalJson` + `sha256Hex` (`snapshots.server.ts`) | Payload hash. |
| `requireStudio()` flag, `StudioBadge`, `tt-studio__*` UI | New screens. |

---

## 2. Artwork-to-product relationship

### 2.1 What the current model already says

- An `ArtworkVersion` is tied to **one** product base version. So "one artwork on several product types" (a mug and a tumbler of Daily Mood Club) means **one artwork with one version per base**: v1 on the mug base, v2 on the tumbler base, and so on. The model already allows this. The awkward part is that version numbers are shared across bases.
- A Shopify product has **one** `CustomizerTemplate`, and each print area has **one** `artworkFileId`. So today a product can show exactly one artwork version.

### 2.2 Proposal: an "application" is (Shopify product) ← (artwork, base key), with versions over time

```
Artwork ──< ArtworkVersion (pins ProductBase vN, profile vN)
                 │ current
                 ▼
         ProductApplication ──1:1── Shopify product (gid)
                 │                    └── CustomizerTemplate (existing, 1 per product)
                 └──< ApplicationEvent (append-only history)
```

- **One artwork, many products:** many `ProductApplication` rows, one per (artwork, base key). For example, one for the mug and one for the tumbler. Each points at its own Shopify product.
- **One product, many artworks:** **not supported in Milestone 6** (recommended). The Customizer and print renderer support one artwork per area, and one product per design is the current launch model. "Many artworks for one blank" stays as many Shopify products. *This is decision D1.*
- **Print areas and templates:** these come from the version's base (`ProductionTemplate`). `compileTemplateConfig` already rejects layers on unknown areas, mixed DPI and non-full-bleed layers.
- **Colours, views and mockups:** each application stores **which variants** (base variant keys) and **which views** (`MockupTemplate` + view keys) it publishes. Shopify variants are built only from enabled `ProductBaseVariant`s in the chosen set. The gallery comes only from `done` `GeneratedMockup`s of that version for those views and variants.
- **Version locking and updates:**
  - An application always points to **one** `currentArtworkVersionId`. Publishing v2 is an explicit **"update application to v2"** that goes through the same preview and confirm.
  - A new artwork version **never** changes a product by itself.
  - The previous version stays linked in history, and existing orders keep their frozen snapshots.
  - A new version on a **different base version** is a "rebase". That is allowed only if the Shopify options/variants still map (validated), otherwise it is refused.

---

## 3. Shopify data structure

### 3.1 Options compared

| Option | Fits existing code | New scopes / app version | Storefront needs | Verdict |
|---|---|---|---|---|
| **A. Keep `$app:customizer` metafield + add `$app:studio` marker metafield + product media + variants** | Yes. The Customizer already reads it, and the helpers exist. | None. `$app` metafields work under `write_products`. A new declared definition is a `shopify.app.toml` change (an app config deploy), which is optional for the marker. | None | **Recommended** |
| B. Metaobject `$app:artwork` (one entry per artwork version), referenced from products | No reader exists. Liquid/theme or the block would have to change. | `write_metaobject_definitions` + `write_metaobjects` (new scopes → re-approval on the store). Definitions are declared in TOML and read-only via the API (Shopify docs). | Only useful if the storefront lists artworks across products ("shop by design"). | **Not now.** Revisit with a storefront artwork catalog. |
| C. Everything only in our DB, nothing extra on Shopify | Yes | None | — | Not enough. A product edited or copied in Shopify admin couldn't be recognised as ours (overwrite protection needs a marker *on Shopify*). |
| D. Product tags only | Partly (the `customizable` tag exists) | None | Theme badges | Keep for the badge only. Tags are merchant-editable and not structured. |

### 3.2 What goes where (recommended)

**In our DB (source of truth):**
- application, version, variant map, media map, payload hashes, history, status;
- all Studio file references (masters stay private).

**On the Shopify product:**

| Field | Content | Who reads it |
|---|---|---|
| `$app:customizer` (existing, json) | `toStorefrontConfig(compiled config)`: areas, zones, fonts. **No file ids.** `artworkUrl` = a public **preview** image (see 3.4). | Theme app block |
| `$app:studio` (new, json, `merchant_read`, storefront none) | `{ applicationId, artworkKey, artworkVersion, artworkVersionId, baseKey, baseVersion, payloadHash, appliedAt }`. This is the ownership marker and trace. | Our app only |
| `$app:fulfillment` (existing pattern, json) | Supplier product, code, variant codes keyed by SKU, areas → print sha256. **No URLs to masters.** | Our order and production tooling |
| Variants | Options from `ProductBase.optionNames` / `ProductBaseVariant.optionValues`. SKUs: **kept as they are on adopted products**; `TT-<ARTKEY>-<BASEKEY>-<VARIANTKEY>` on products Studio creates; uniqueness checked first (§3.8). Cost and weight from the base. Untracked inventory, `CONTINUE`. | Shopify / checkout |
| Media | The chosen `done` mockups, in `view.sortOrder` then variant order. Alt text: `"<artwork> – <view> – <colour> [tt:<sha12>]"`; the `[tt:…]` tag identifies Studio media on re-read. **Created products:** the first `productSet` that creates the product may carry its initial `files` (nothing exists yet to lose); after that, mockups are appended with `productUpdate(media:)`. **Adopted products:** **append only** with `productUpdate(media:)`; merchant images are never removed (§3.9). | Theme gallery |
| Tag `customizable` | Existing badge tag | Theme |
| Status | **DRAFT only.** Activation stays a human step in Shopify admin (no `write_publications`). | — |

### 3.3 Internal ID ↔ Shopify ID mapping

- `ProductApplication.shopifyProductId` (gid), unique per shop. It is also `CustomizerTemplate.productId` (already unique), so the two always agree.
- `variantMap`: `{ [productBaseVariantId]: { variantGid, sku } }`. Written into the existing `CustomizerTemplate.studioVariantMap` (gid → base variant id) so order snapshots keep working with no change.
- `mediaMap`: `{ [generatedMockupId]: { mediaGid, sha256 } }`, so an update only uploads what changed.
- Lookups always use the **stored gid**. Handle is used only for the first-create collision check.

### 3.4 Referencing artwork versions and mockup assets

- **Artwork version:** by id in our DB and in the `$app:studio` marker. Print reads the private `artworkFileId` + sha256 (unchanged, never public).
- **Mockups:** a private `StoredFile` is uploaded to Shopify through `stagedUploadsCreate` and then attached as product media, so it becomes a public CDN image. That is fine for mockups, which are marketing images, not print masters.
  - **Verified in 6.1:** `stagedUploadsCreate` (resource `IMAGE`) + `productSet(files:)` / `productUpdate(media:)` work with `write_products` only.
  - `productCreateMedia` **no longer exists** in API `2026-07` (6.1 schema check).
  - **Verified in 6.1:** `productSet(files:)` is a full replacement, and media left out of the list are **permanently deleted** (re-attaching by id then fails with "Media ids do not exist"). `productUpdate(media:)` **appends**. A `productSet` without `files` leaves media untouched.
  - **No safe detach exists with the current scopes.** `fileUpdate(referencesToRemove)` needs `write_files`, and checking files needs `read_files`; neither is granted. See §3.9 for the media rules that follow.
- **Storefront preview (`artworkUrl`):** Studio must provide a public **preview** image, never the print master. **On adopted products, the existing `artworkUrl` is kept** (`compileTemplateConfig` already keeps the previous value), so adoption adds no extra image for it. Proposal: a down-scaled (for example 1200 px wide) render of the master, uploaded as a media item marked as a non-gallery image, or as a Shopify File. A Shopify File would need `write_files`: *decision D5*. This closes finding F3 for Studio products.

### 3.5 Preventing duplicates

- DB: `ProductApplication @@unique([shop, shopifyProductId])` and `@@unique([shop, artworkId, baseKey])`. Applying the same artwork to the same product type twice opens the existing application; it never makes a second product.
- Queue: `Job.dedupeKey = apply:<applicationId>`, so only one apply job per application can run.
- Shopify: create with a **stored idempotency key**.
  - Before calling `productSet` for a new product, the application row is saved with `status=creating` and a handle.
  - On retry, Shopify is first searched by that handle **and** the `$app:studio.applicationId` marker. If the product exists, it is adopted instead of created again.
- Media: `mediaMap` + the `[tt:<sha12>]` alt tag mean a retried upload is skipped once a mockup's media is on the product. Before every append, the product's media are re-read and only missing tags are appended (§4.2 S3).

### 3.6 Updates, drift and the `products/update` webhook (R2)

- Every apply builds a **payload** and its `payloadHash`. The payload covers title, description, options and variants, SKUs, media list, compiled storefront config, fulfillment map and marker. If the hash equals `lastAppliedHash`, the apply is a no-op ("already up to date").
- **Shopify-side fingerprint.** After every successful apply, Studio records:
  - `lastShopifyUpdatedAt` (the product's `updatedAt` read back in the verify step);
  - `lastShopifyFingerprint`, a sha256 over the fields Studio manages, as read back from Shopify: title, handle, status, variants (id, sku, price, options), media ids in order, and the three `$app` metafield values.
- **Drift check before any write:** read the product. Then:
  - if the `$app:studio` marker is missing or names another application → **refuse** (`conflict`);
  - if the fingerprint differs from `lastShopifyFingerprint` → `conflict`. Studio shows a field-by-field diff and requires the explicit "Overwrite Shopify changes" confirmation;
  - if the product is ACTIVE → only artwork-version and metafield changes are allowed, after a confirmation. Variants and media are never replaced (D3), and on adopted products media are append-only in any state (§3.9);
  - ARCHIVED or deleted → refused.
- **`products/update` webhook (Phase 6.4):**
  1. The new route `webhooks.products.update.tsx` uses `authenticate.webhook` (same pattern as `webhooks.orders.create.tsx`).
  2. It finds the application by `shopifyProductId`. A product without an application is ignored.
  3. **It ignores our own writes.** The webhook payload's `updated_at` is compared with `lastShopifyUpdatedAt`; if it is not newer, it is ignored. While an apply job is running (`status=applying`), events are recorded but not acted on, because the job's verify step decides.
  4. Otherwise it re-reads the product through the Admin API (the payload alone is not trusted for the diff), recomputes the fingerprint, and if it differs, sets `status=conflict` and appends an `ApplicationEvent` (`external_change`) with the changed field names.
  5. **It never writes to Shopify and never syncs anything back.** Resolving is a human choice in Studio: "Overwrite Shopify changes" (re-apply), "Accept Shopify changes" (record the new fingerprint and keep the application, only if the managed metafields are intact), or "Detach" (stop managing the product).
  6. Duplicate deliveries are harmless: each delivery is checked against the stored fingerprint, and the event is keyed by the webhook id (`X-Shopify-Webhook-Id`), with duplicate events skipped.
- **`products/delete` (included, E5):** it sets `status=deleted`, records an event, and makes no Shopify call. Later Studio actions on that application are refused, except Detach and viewing history.
- **Terminal states (A5):** `detached` and `deleted` are terminal for webhooks.
  - Any webhook for a product whose application is `detached` only records an `ignored_detached` event: no status change, no conflict, no re-read, and the application is never reactivated.
  - A `deleted` application ignores later `products/update` deliveries, and a repeated `products/delete` is a no-op.
  - Duplicate deliveries are skipped by `X-Shopify-Webhook-Id` before any state change (T-WH-7..9).
- **Subscribing** to both `products/update` and `products/delete` is a `shopify.app.toml` change **that needs Ryan's separate approval** (E5, C3), as does any dev app configuration deploy. No new scope is needed (`write_products` implies read). **(UNVERIFIED)** It may need `shopify app deploy` of the **dev app config** (`shopify.app.toml` only) rather than being picked up by `shopify app dev`. That would be checked in 6.1 and done only with approval. It is never done on the production configs.

### 3.7 Adopting an existing product: pre-adoption check and backup (R1)

Adoption (mode `adopted`) is how the Daily Mood Club Mug draft would come under Studio. It happens in three separate steps, each one recorded.

**Step A: pre-adoption check (read only).** All must pass. Any failure refuses adoption and lists the reasons.

| Check | Rule |
|---|---|
| Store | The dev store (§5.3). |
| Product exists, status | Exists and is `DRAFT`. |
| Ownership | No `$app:studio` marker, or a marker naming this same application. |
| Customizer template | No `CustomizerTemplate` for the product, or one with **0 designs** and `artworkVersionId = null` (the dev DB shows 0 designs for this mug). |
| Orders | `orderHistoryCheck(productId)` returns `none` / `found` / `unknown` (§3.10). Adoption is **refused** unless the result is `none`. |
| Options and variants | The application's chosen base variants must match the product's variants **exactly**: the same option name, the same set of values, one to one, with nothing extra on either side. Each match must also agree on the supplier code in `$app:fulfillment`. **For the mug: exactly `Color` = {Black, Navy}** (base keys `black` ↔ JSI85I, `navy` ↔ OBKU2B). **White is excluded** until its supplier code is verified (the base still has the placeholder `PILOT-WHITE`); a mug application that selects White is refused. |
| SKUs | Every existing SKU is present, non-empty and unique in the store (§3.8). |
| Media | Every existing media item is recorded (id, alt, position, status) and must be `READY`. Adoption **never removes** them; Studio mockups are appended after them (§3.9). |
| Prices | Existing prices are recorded and **kept** (E4). No currency conversion: the dev store is VND and the catalog is USD, so catalog prices are never written to an adopted product. |
| Metafields | Every metafield the app can read on the product is listed. `$app:customizer` and `$app:fulfillment` are expected (script-made). Any other namespace is reported, and Studio never changes it. |
| Backup | Step B succeeded: the JSON and every image's bytes are stored and checksummed. |

**Step B: backup (before any write).**
- **Content:**
  - product: id, handle, title, description HTML, vendor, product type, tags, status, `updatedAt`;
  - options: name, position, values in order;
  - variants: id, title, position, option values, SKU, barcode, price, compare-at price, inventory policy, taxable, and inventory item (tracked, unit cost, weight + unit, requires shipping);
  - media: id, type, alt, status, position, CDN url, width, height, **and the image bytes** (see Storage);
  - all metafields readable by the app: namespace, key, type, value;
  - the local `CustomizerTemplate` row as JSON.
- **Not backed up** (Studio never changes them on an adopted product, so nothing to restore): inventory quantities and locations, sales channels/publications, collections, SEO fields, product category, theme template suffix, variant images, selling plans.
- **Storage:**
  - one canonical JSON document stored as a **private** `StoredFile` of the new kind `studio_shopify_backup` (sha256 recorded). It is referenced from the `adopt_backup` `ApplicationEvent` and from `ProductApplication.adoptionBackupFileId`;
  - same storage backend as other Studio files; never public; no secrets (the product data contains none);
  - **image bytes (E1 option C):** each existing image is downloaded once from its Shopify CDN URL and stored as a private `StoredFile` of kind `studio_shopify_backup_image`. Its sha256 and size are recorded next to the media id in the backup JSON. A download failure fails the backup, and adoption stops;
  - the backup is written and its checksums verified **before** the first Shopify write of the adoption;
  - **verification before use:** before any Data restore or Re-upload, the backup JSON is re-read and its sha256 recomputed against the value recorded in the `adopt_backup` event and `adoptionBackupFileId`. Before each Re-upload, the image bytes' sha256 is recomputed against the backup JSON. Any mismatch or missing file refuses the operation with no Shopify call (T-RESTORE-7/8).
- **Restore** (§3.9): three operations, named separately in the UI and in events. None of them is called a "complete restore".
  - **Data restore** re-applies the **restorable** fields below, in one `productSet` with **no `files` field**, plus one `metafieldsSet`. Then it clears the `$app:studio` marker, restores the local `CustomizerTemplate` row, and sets the application to `detached`. It goes through the same guard, backup verification, drift check and confirmation.
  - **Full gallery restore** is **not supported** in M6 (no safe, verified detach; §3.9). Data restore **keeps every image**, merchant and Studio-added; the result lists the Studio-added images still on the product for optional manual removal in Shopify admin.
  - **Re-upload original image**: if an original image was deleted in Shopify, it is appended again from the backup bytes (sha256 verified first). It gets a new media id with the same pixels.

**Restorable vs reference-only fields (A2)**

| Backed-up field | Data restore | Notes |
|---|---|---|
| Title, description HTML, vendor, product type, tags | **Restored** | |
| Options: names, order, values and value order | **Restored** | Sent as `productOptions` with the variants. Studio does not change options on adoption (exact match rule), so this normally confirms no change. |
| Variant option values | **Restored** | Per variant id |
| Variant SKU, barcode, price, compare-at price, inventory policy, taxable | **Restored** | Per variant id |
| Inventory item: tracked, unit cost, weight + unit, requires shipping | **Restored** | Through `productSet` variant `inventoryItem` where the 2026-07 schema accepts the field. Any field it does not accept is sent with `inventoryItemUpdate` (needs no new scope with `write_products`; **to verify against the schema in 6.4 before relying on it**). If neither works, the field moves to reference-only and the UI says so. |
| `$app:customizer`, `$app:fulfillment` values | **Restored** | `metafieldsSet` (upsert) |
| `$app:studio` marker | **Removed** | Did not exist before adoption |
| Local `CustomizerTemplate` row | **Restored** | DB transaction |
| Product id, variant ids | Reference only | Used to target the restore. A backed-up variant id that no longer exists **refuses the variant part** (Studio never recreates variants with new ids automatically); the UI names the missing variant. |
| Handle | Reference only | Studio never changes it on adopted products; a difference is shown, not reverted. |
| Status | Reference only | Studio never changes it on adopted products; a difference is shown. |
| `updatedAt`, variant title, variant position | Reference only | Derived or Shopify-managed |
| Media: id, alt, position, URL, size, status | Reference only | Media are never removed or reordered on adopted products (§3.9). Differences are listed. |
| Image bytes | Used only by **Re-upload original image** | Not applied by Data restore |
| Metafields of other namespaces | Reference only | Studio never writes them |

- **Variant writes in a restore** always send the **complete** variant list by id, because `productSet` treats `variants` as the full set. A variant that exists on Shopify but not in the backup (added later by a person) is **kept**: it is included unchanged in the list, and the UI reports it.
- **UI:** before confirming, the restore screen shows three lists: *will be restored* (with current → backed-up value for each field that differs), *will not be restored* (reference-only fields that differ, Studio-added and other images, extra variants), and *not backed up*. The button reads "Restore product data". It never reads "Restore" alone or "Full restore".
- **After the restore** the product is re-read and compared with the backup (T-RESTORE-6). Any restorable field that still differs fails the operation as `data_restore_incomplete`, listing the fields; the application stays `applied` and the marker is kept until it succeeds.
- Tests T-ADOPT-4, T-RESTORE-1..8.

**Step C: adopt (first apply).**
- The normal apply pipeline runs with `mode=adopted`.
- **SKUs are preserved:** the variant map links each existing Shopify variant id to its base variant; `productSet` sends the same variant ids and SKUs.
- **Variants:** on the mug, exactly Black and Navy, on their existing ids. If no variant field changes, S4 sends **no `variants` at all**. If one does, S4 sends the **complete** variant list by id, because `productSet` treats `variants` as the full set.
- **Prices:** existing prices are kept (E4). The configuration form shows them read-only on adopted products in M6, and no USD→VND conversion is ever made.
- **Media:** the merchant's images stay where they are. The Studio mockups are **appended** after them with `productUpdate(media:)` (§3.9). `productSet` for an adopted product **never contains `files`** (E6).
- **Manual template:** the existing manual `CustomizerTemplate` row becomes the Studio template through `applyArtworkVersionToTemplate`; its old config is in the backup.

### 3.8 SKU rules (R3)

- **Adopted products:** existing SKUs are never changed. A base variant matched to an existing Shopify variant keeps that variant's SKU.
- **Created products and new variants:** `TT-<ARTKEY>-<BASEKEY>-<VARIANTKEY>`, uppercased, `[A-Z0-9-]` only, at most 64 characters.
- **Uniqueness check** before every `productSet` that creates or changes variants. Shopify does not enforce SKU uniqueness, so Studio does, in two places:
  1. **Store-wide:** `productVariants(query: "sku:'<sku>'")` for each SKU. Any hit on a variant that is not one of this application's variant ids → refuse ("SKU already used by <product>").
  2. **Within the payload:** no duplicates.

  An empty SKU is refused for created products. On adopted products it is reported in the pre-adoption check, and adoption is refused until fixed in Shopify by a person.
- The check runs in **prepare** (shown in the preview) and again **inside the job** just before `productSet` (a race with a person editing in Shopify is still possible but is caught by the verify step).

### 3.9 Media rules (E1, E6)

| | Created products (Studio made them) | Adopted products |
|---|---|---|
| Add Studio mockups | `productUpdate(media:)` **append** (no `productSet.files` needed to add) | `productUpdate(media:)` **append only** |
| Remove an image | Allowed only for Studio's own mockups on a Studio-created DRAFT. Leaving it out of the complete `productSet(files:)` list **permanently deletes** it, verified in 6.1 (W3/W4). Requires a confirmation that says "deleted permanently". | **Never** (no verified safe detach; merchant images and Studio images both stay) |
| `productSet` with `files` | Only to remove **confirmed** Studio-owned media, built by `setCreatedProductFiles` from a fresh read (below). Never used to add or reorder. | **Never** (enforced in the write module, test T-MEDIA-1) |
| Reorder | `productReorderMedia`, which is **not yet verified**; until it is tested, new mockups stay in append order. | Not used in M6 (Studio images stay after the merchant's) |
| Duplicates from a lost append response | Next run re-reads the product and finds them by the `[tt:<sha12>]` tag; on created products, a Studio-owned duplicate may be removed only through the confirmed removal path below; otherwise it is left and recorded | Re-read before append prevents most. A duplicate that still appears is **left in place**, recorded as `duplicate_media`, and shown to the admin for manual removal in Shopify |
| Restore | Discard draft (`productDelete`, which deletes the product's images with it) | Data restore only; full gallery restore not supported (§3.7) |

**Removing Studio media from a created product (A1).** `productSet(files:)` replaces the whole gallery, so the guard protects **every** image, not only Studio's. `setCreatedProductFiles(applicationId, removeMediaIds, confirmation)` is the only code path that builds a `productSet` input with `files`. It works like this:
1. Refuse unless `application.mode === "created"`, the product is on the dev store (D13), and `confirmation` is the separate "Permanently delete these Studio images" confirmation naming exactly `removeMediaIds`.
2. **Re-read every current media item** on the product (paginated to the end; any read error refuses).
3. **Ownership:** a media item is Studio-owned only if **both** its id is in `mediaMap` **and** its alt carries the matching `[tt:<sha12>]` tag. Anything else is treated as **not owned**: merchant uploads, items whose alt a person edited, items Studio cannot identify. **If ownership cannot be established, the image is preserved.**
4. Refuse if any id in `removeMediaIds` is not Studio-owned by that rule.
5. Back up the bytes of every non-Studio image (private `StoredFile`, as in §3.7) before the call.
6. Build `files` = **every current media id in current order** minus `removeMediaIds`, all by id (no new uploads in this call).
7. Immediately re-read `updatedAt` and the media id list; if either changed since step 2, start again from step 2 (at most 3 times, then refuse).
8. Call `productSet`. Re-read afterwards: every id that was not in `removeMediaIds` must still be present. A missing one is recorded as `media_lost` with its backup file and shown to the admin with a "Re-upload" action.

There is no other path to `productSet.files`. A source-scan test (T-GUARD-2) keeps it that way. Shopify has no compare-and-set on media, so a person adding an image in the few hundred milliseconds between step 7 and step 8 is the residual risk. Step 8 detects it, and step 5 does not cover it (the image did not exist yet), so the removal action is kept rare: only on DRAFT products, only on explicit request. **Nothing in Studio claims to delete media from an adopted product's gallery.**

### 3.10 Order history check (C1, E2)

`orderHistoryCheck(shop, productId)` returns `{ result: "none" | "found" | "unknown", reason, evidence }`. `none` is returned **only** when **every** condition holds, on either path.

**Path 1, `read_all_orders` granted** (in `currentAppInstallation.accessScopes`):
1. Complete search: `orders(query: "product_id:<id> status:any")`, `first: 250`, until `pageInfo.hasNextPage = false`, every page without an error or an unrecovered throttle.
2. Zero orders.

**Path 2, young store without `read_all_orders`** (the store-age rule, E2, tightened by A3):
1. `shop.createdAt` is read live from Shopify on every check, not cached, and is later than `now − 60 days + 1 day`.
2. **Window basis:** verified by V1 (2026-12-13) for an order created through `orderCreate`. Its visibility follows `createdAt`, not `processedAt` (§12.1). Only `orderCreate` was tested; other import routes are assumed to behave the same, and conditions 3 and 4 are the defence if they don't.
3. **No imported or back-dated orders are visible:** a full unfiltered scan of all orders (`status:any`, to the last page) finds no order whose `processedAt` or `createdAt` is earlier than `shop.createdAt`, and none older than `now − 59 days`.
4. **Count agreement:** `ordersCount(limit: null)` is `EXACT` and equals the number of orders the scan returned.
5. Complete `product_id` search as in Path 1, with zero orders.

| Situation | Result |
|---|---|
| Any order returned for the product | `found` |
| No `read_all_orders` and the store is older than 59 days | `unknown` |
| Any visible order processed or created before `shop.createdAt`, or older than 59 days | `unknown` (evidence of imported or back-dated history) |
| `ordersCount` not `EXACT`, or different from the scanned count | `unknown` |
| Any page error, timeout, unrecovered throttle, or a stop with `hasNextPage = true` | `unknown` |
| `shop.createdAt` missing or unreadable | `unknown` |
| All conditions of Path 1 or Path 2 hold, zero orders | `none` |

**Imported historical orders (A3).**
- **What is known:**
  - Shopify documents that, by default, only the last 60 days of orders are accessible, and that older orders need `read_all_orders`.
  - Orders can be imported, for example through `orderCreate` with a past `processedAt`, or by migration apps. Their `processedAt` can then be much older than the store itself.
  - A Shopify community thread (2020, anecdotal) reports that imported orders get `created_at` = the import time and keep the original date in `processed_at`.
- **What is not documented:** whether the 60-day limit is measured on `createdAt` (import time) or `processedAt` (original date). I found no Shopify documentation that settles it.
- **Consequence:**
  - If the limit uses `processedAt`, a young store could contain imported orders that are **hidden** from the app. The store-age rule alone would then wrongly return `none`.
  - Conditions 3 and 4 detect visible imports and some inconsistencies, but they cannot see a hidden order, and `ordersCount` may itself be limited by the same window.
  - So, without verification, completeness **cannot be established**, and Path 2 returns `unknown`.
- **V1, a verification spike (needs Ryan's separate approval; no new scopes):**
  1. On the dev store, create **one** test order with `orderCreate` and a `processedAt` 90 days in the past, on a throwaway product. The app already has `write_orders`.
  2. Read it back with the app's `read_orders` token: is it returned by `orders`, by `product_id:` search, and counted in `ordersCount`?
  3. Cancel and delete the test order (`orderCancel`/`orderDelete`) and the throwaway product.
  4. **Interpretation:**
     - If the back-dated order is visible, the window is on `createdAt`, and Path 2 can be enabled (with conditions 3–4 kept as defence in depth).
     - If it is hidden, Path 2 is **removed permanently**, and every store without `read_all_orders` returns `unknown`.
  5. If V1 is not approved, Path 2 stays off. Adoption (including the mug) then needs `read_all_orders`, which is a scope change needing separate approval.
- **Dev store evidence today (read only, 2026-12-13):**
  - `shop.createdAt = 2026-12-11T04:18:07Z`; `ordersCount = 12 (EXACT)`.
  - The full scan returns #1001–#1012, contiguous, all with `createdAt` ≈ `processedAt` on 2026-12-11/12. The source names are the app ids and `web`, so there are no visible imports.
  - The mug has 0 orders by `product_id`.
  - Revision 5: V1 is done (§12.1), so Path 2 applies; on 2026-12-14 the mug check is expected to be `none` (re-run before any adoption).
- The evidence (scopes, `shop.createdAt`, the scan summary, counts, pages read, query, timestamp, and whether V1 is done) is stored in the `adopt_check` / `discard_check` event.
- Adoption and Discard draft run the check **again** immediately before the write.

---

## 4. Application workflow

```
[Select approved artwork version] → [Select product base / target]
   → validate (+ pre-adoption check & backup when adopting)
   → prepare (DB only, nothing on Shopify) → preview
   → confirm "Apply to Shopify" → job: apply_artwork
        S1 lock & re-validate        S5 compile template (DB tx)
        S2 drift + SKU check         S6 metafields: customizer, studio, fulfillment
        S3 upload media              S7 tag customizable
        S4 productSet DRAFT          S8 read back & verify → applied
```

### 4.1 Steps

1. **Select artwork.** Only versions with `status=approved` and `lockedAt` are listed. Retired versions are hidden.
2. **Select target.**
   - **(a) Create a new DRAFT product** (default for new artworks).
   - **(b) Adopt an existing product** (§3.7: check, backup, typed confirmation). For the mug pilot (D2).
3. **Validate** (server, read only):
   - the version is approved and locked; its base is active and locked; its profile is active and locked;
   - `compileTemplateConfig` succeeds;
   - the variants are enabled on the base;
   - every chosen view × variant mockup is `done`, or Studio offers "Render missing mockups";
   - the price is set;
   - the handle is free or belongs to this application;
   - SKU rules pass (§3.8);
   - the store is the dev store (§5.3).
4. **Prepare.** The `ProductApplication` row is created or updated as `prepared`, with the built payload and `payloadHash`. Nothing is written to Shopify.
5. **Preview.** Shows:
   - the variant table (SKU, price, cost; "kept" or "new" per SKU);
   - the gallery in final order;
   - for adoption, the existing images (kept) and the Studio mockups that will be appended after them;
   - the storefront config summary;
   - the diff against the last applied payload, or against the backup when adopting.
6. **Confirm.** One button naming the exact action and target. It posts `payloadHash`, and the server refuses if the payload changed since the preview.
7. **Apply job** `apply_artwork`, `dedupeKey = apply:<applicationId>:<payloadHash>`. Each step writes an `ApplicationEvent` (start/ok/fail) before moving on. Steps are described with their recovery in §4.2.

### 4.2 Partial failures and recovery (R5)

**Principles**
1. **Shopify writes happen outside DB transactions.** A DB transaction never stays open across a network call.
2. **Write ahead, then act, then confirm.** Before each Shopify write the job records `step_started` with the intended payload hash. It then calls Shopify. After the call it records `step_ok` with the returned ids. If the process dies between the call and the record, the next run sees `step_started` without `step_ok` and **re-reads Shopify** to find out what happened before doing anything.
3. **Every write is idempotent by construction:**
   - `productSet` is identified by the stored product gid. For a new product, the application's own handle plus the `$app:studio.applicationId` marker are set in the same `productSet` call, so a lost response can be found again;
   - `metafieldsSet` and `tagsAdd` are upserts;
   - media are keyed by the `[tt:<sha12>]` alt tag and `mediaMap`, and re-read before every append (§3.9).
4. **The DB part (S5) is one transaction** that is a pure function of (version, application). Re-running it gives the same rows. `applyArtworkVersionToTemplate` already leaves the template unchanged on a compile failure (tested).
5. **The storefront only sees complete states.** The product stays DRAFT throughout. The `$app:customizer` metafield (S6) is written only after the template is compiled (S5). If S6 fails, the storefront keeps the previous config, which matches the previous version, still valid for its own snapshots.

**Recovery per step**

| Step | Writes | If it fails or the worker dies | Recovery on retry |
|---|---|---|---|
| S1 Re-validate | — | Nothing written | Re-run |
| S2 Drift + SKU check | — | Nothing written; conflict/SKU error → `conflict` / `failed`, no retry | Human resolves; then Retry |
| S3 Upload media | Staged upload + attach. New product: in the creating `productSet` (S4). Existing product (created or adopted): `productUpdate(media:)` append | Some images attached, others not; or a response lost after an append | Re-read product media; skip mockups whose `[tt:]` tag is already present; append or set only the missing ones. `FAILED` media: on created products, recorded and re-uploaded once by append; removal of the failed item only through the confirmed path in §3.9 and re-uploaded once; **on adopted products, left in place** (no safe remove), recorded, and the job fails naming the image. Duplicates on adopted products are recorded as `duplicate_media` and never removed by Studio |
| S4 `productSet` DRAFT | Product, variants, SKUs, marker. **Adopted: never `files`; `variants` only when changed, then the complete list by id** | Response lost; product may or may not exist/changed | Created mode: search by stored gid, else by handle **and** marker `applicationId` → adopt the found product id; if none, create again (safe: nothing existed). Update mode: re-read and compare the fingerprint to the intended payload; if it already matches, mark `step_ok` |
| S5 Compile template (DB tx) | `CustomizerTemplate` + application current version + variant map | Tx rolls back fully | Re-run the same tx (deterministic) |
| S6 Metafields | `$app:customizer`, `$app:studio`, `$app:fulfillment` in **one** `metafieldsSet` call (atomic per call on Shopify) | Not written | Re-send (upsert) |
| S7 Tag | `customizable` | Ignored as today (badge only) | Re-send |
| S8 Verify | Application `applied`, fingerprint, `updatedAt` | Mismatch → `failed: verification` with the diff | Retry re-runs from S2 (drift check will explain the mismatch) |

- **Retry:** the queue's existing backoff handles network errors (`maxAttempts`). Logic errors (validation, conflict, SKU) fail fast without auto-retry. The Retry button restarts from the first step lacking `step_ok` for the current `payloadHash`.
- **Crash between DB and Shopify in the other order** (S5 done, S6 not): the DB already says version N while the storefront metafield still shows N−1. This is safe (DRAFT product; existing designs carry their own snapshots), and it is visible as `status=applying` with the last step S5. A retry finishes S6.
- **Stuck jobs:** the existing worker lock timeout takes over a dead job. An application stuck in `applying` with no live job shows "Resume".
- **Rollback:**
  - for an update, "Revert to previous version" re-applies the last applied version (same pipeline);
  - for an adopted product, **Data restore** from backup (§3.7). Media are not rolled back: all images stay;
  - for a created product, "Discard draft" (`productDelete`), only if Studio created it, it is still DRAFT, the order search returns `none` (not `unknown`, C1), and it is on the dev store (D4);
  - nothing is rolled back automatically.

---

## 5. Data integrity, audit and guards

| Guarantee | Mechanism |
|---|---|
| Only approved, locked versions | Validation in prepare and again in S1; `applyArtworkVersionToTemplate` refuses others; DB lock triggers; FK `currentArtworkVersionId` with `onDelete: Restrict`. |
| Shopify products not overwritten by accident | Marker; fingerprint drift check; `products/update` → conflict; DRAFT-only for variants and media; ACTIVE needs confirmation; adoption only through §3.7; confirm by `payloadHash`; dev-store guard. |
| No duplicate records | Unique keys (§3.5); job dedupe; payload-hash no-op; marker-based re-discovery (§4.2); webhook id dedupe. |
| Artwork updates don't silently change products | Products change only on an explicit apply of a chosen version; a new version shows "Update available". Existing orders are frozen by `TemplateSnapshot` and order manifests (tests T-ORD). |
| Traceability | §5.1 |

### 5.1 `ApplicationEvent` audit record (R4)

Append-only; a DB trigger blocks UPDATE and DELETE except the shop purge (same pattern as `TemplateSnapshot` and the Studio purge flag).

| Field | Content |
|---|---|
| `id`, `createdAt` | Event id and timestamp (UTC, DB clock) |
| `shop` | Shop domain |
| `applicationId` | Application |
| `actor` | `{ type: "staff" \| "system" \| "webhook", staffUserId?, staffName? }`. Staff id comes from the session token `sub` if Phase 6.1 confirms it (D7); else `{ type: "staff" }` with no id. Jobs record the actor who confirmed. |
| `action` | `prepared`, `adopt_check`, `adopt_backup`, `discard_check`, `confirmed`, `step_started`, `step_ok`, `step_failed`, `applied`, `conflict`, `external_change`, `product_deleted`, `duplicate_media`, `media_lost`, `ignored_detached`, `resolved`, `reverted`, `data_restored`, `data_restore_incomplete`, `original_image_reuploaded`, `discarded`, `detached` |
| `step` | `S1`–`S8` for job steps |
| `artworkId`, `artworkVersionId`, `artworkVersion` | Source version (id and number) |
| `productBaseId`, `mockupTemplateId` | Exact versions used |
| `shopifyProductId` | Product gid (null before creation) |
| `payloadHash`, `previousPayloadHash` | What was intended, and what was there before |
| `result` | `ok` / `failed` / `skipped` / `conflict` |
| `error` | `{ code, message, shopifyUserErrors[] }`, messages truncated to 2 KB |
| `details` | Step facts: variant ids/SKUs written, media ids, metafield keys, backup file id + sha256, fingerprint, webhook id, job id + attempt |
| `durationMs` | Step time |

**Never stored:** access tokens, session ids, API keys or secrets, request headers, HMACs, signed URLs (the `exp`/`sig` query strings), staged-upload credentials (the `parameters` returned by `stagedUploadsCreate`), or customer personal data. A redaction helper strips those keys, and `/files/:id` query strings, before an event is written (test T-AUD-3).

### 5.2 Protecting Studio-managed templates in the Products editor (R6)

A template is **Studio-managed** when `artworkVersionId` is set or a `ProductApplication` points at it.
- The **list page** shows a "Managed by Studio" badge and links to the application.
- The **editor page** is read-only: the loader returns `managed: true`; the form is disabled with a message and a link to Studio.
- **Server-side enforcement** (the real guard; the UI is a convenience):
  - the `app.templates.$id` action refuses save and delete for managed templates (403 with a message), whatever the client sends;
  - `upsertTemplate` (manual path) and `deleteTemplate` refuse managed rows unless called from the Studio service with an explicit flag;
  - `app.templates._index` "Add product" refuses a product that has an application.
- A managed template is removed only by "Detach" in Studio, which keeps the history and requires that no draft orders reference it.
- This ships in **Phase 6.3**, before any Studio write to Shopify can create managed templates (tests T-ED).

### 5.3 Dev-store restriction (R8)

All Milestone 6 Shopify writes and deletions go through **one module** (`app/services/studio/shopify-product.server.ts`). Every exported write function calls `assertStudioWriteAllowed(shop)` first:
- `STUDIO_ENABLED === "true"` **and**
- `shop` is in `STUDIO_SHOPIFY_WRITE_SHOPS`, a comma-separated allow-list, unset by default. Only the dev `.env` sets `typetees-development.myshopify.com` **and**
- `shop` is not one of the known production shop domains, refused even if listed (defence in depth; `5nam01-r0`).

Covered writes: `stagedUploadsCreate`, `productSet`, `productUpdate`, `productDelete`, `metafieldsSet`, `tagsAdd`/`tagsRemove`. No file detach or delete mutation is used: `fileUpdate` and `fileDelete` are out of scope (no `write_files`).
- The webhook handler and verify step only **read**.
- A lint-style test fails if any file outside this module contains one of those mutation names in Studio code (T-GUARD-2).
- Production configs (`shopify.app.prodtest.toml`, `shopify.app.production.toml`) are not changed in Milestone 6.

---

## 6. Admin UI proposal (Studio, behind `STUDIO_ENABLED`)

1. **Studio overview** gains an **Applications** card: product, artwork, version, and a status badge (`prepared`, `applying`, `applied`, `failed`, `conflict`, `deleted`, `update available`).
2. **Artwork detail** gains "Apply to Shopify" on approved versions, and the list of products this artwork is applied to.
3. **New application page** `/app/studio/applications/new?version=…`, with sections:
   - **Target:** new product, or adopt a draft (resource picker; the pre-adoption check is shown as a checklist with pass/fail per row).
   - **Configuration:** title, handle, description, price, colours, views; missing mockups with "Render".
   - **Preview:** variant table with SKU kept/new and prices (kept, read-only when adopting); gallery showing existing images (kept) followed by the Studio mockups to append; storefront summary; diff; validation list; the order-check result with its evidence.
4. **Confirm dialog:** the exact action, store and counts, plus a typed confirmation for adoption and overwrite.
5. **Application detail:**
   - live step list (S1–S8);
   - result with links to Shopify admin and storefront preview;
   - **History** (the audit table, filterable);
   - backup download (adopted only);
   - actions: Retry / Resume, Update to latest version, Revert, Resolve conflict (overwrite / accept / detach), **Data restore** (adopted; it says plainly that images are not removed and lists the Studio-added images left on the product), Re-upload original image (adopted, from backup), Discard draft (created only);
   - every action is enabled only when its guard allows it.
6. **Products editor:** managed rows are badged and read-only (§5.2).

Messages show next to the button that caused them.

---

## 7. Implementation plan

Each phase is dev store only, has its tests plus `npm run check`, ends in a local commit, and stops for approval. No push without approval.

### Phase 6.1: Shopify spike (dev store; no schema, no UI)

- **Scope:** a dev-only script against **one throwaway DRAFT product** made for the spike, deleted at the end (D10). It proves:
  - staged upload → `productSet(files:)` and/or `productUpdate(media:)` under current scopes;
  - `productSet` file-list replacement (detach without deleting the files). **Done (see the [6.1 report](PHASE_6_1_SPIKE_REPORT.md)): replacement deletes; no safe detach with the current scopes.**
  - `$app:studio` metafield without and with a TOML definition;
  - `productVariants(query: sku:)`;
  - the read-back shape for the fingerprint;
  - `sub` in the session token (D7);
  - whether `products/update` subscriptions apply with `shopify app dev` or need a dev-app config deploy.

  Also a **read-only** pre-adoption report of Daily Mood Club Mug (no writes to it).
- **Shopify API:** the mutations above on the throwaway product only; reads on the mug.
- **Output:** a spike report and the mug pre-adoption report. No commit of the script without approval.

### Phase 6.2: Data model (one additive migration on the dev DB, the usual DB safety rules)

- **`ProductApplication`:**
  - ids and keys: id, shop, artworkId, baseKey, currentArtworkVersionId (FK Restrict), previousArtworkVersionId, mockupTemplateId, customizerTemplateId (unique), shopifyProductId (unique per shop), handle;
  - mode `created` | `adopted`, status, variantKeys, viewKeys, price;
  - maps and hashes: variantMap, mediaMap, preparedPayload, preparedHash, lastAppliedHash, lastShopifyUpdatedAt, lastShopifyFingerprint;
  - adoptionBackupFileId (FK Restrict), lastError, timestamps;
  - unique `(shop, artworkId, baseKey)`.
- **`ApplicationEvent`** (§5.1) with an append-only trigger; unique `(shop, webhookId)` where set.
- **`StoredFile` kind** `studio_shopify_backup` (the kind column is free text; type union only).
- Purge support in `deleteStudioDataForShop`.
- **Tests:** T-DB-1..6.

### Phase 6.3: Guards, prepare, validate, preview (no Shopify writes)

- **Backend:**
  - `assertStudioWriteAllowed` and the empty write-module skeleton (R8);
  - Products-editor protection (R6);
  - `buildApplicationPayload` (pure);
  - validation, SKU rules (store-wide query is read only), pre-adoption check (read only);
  - the backup builder: it reads Shopify and writes the private backup file and event. No Shopify write.
- **UI:** new application page, preview, adoption checklist, "Managed by Studio" badges.
- **Tests:** T-GUARD, T-ED, T-PAY, T-VAL, T-SKU (with mocked GraphQL), T-ADOPT-1..3, T-AUD-3.

### Phase 6.4: Apply job + `products/update` webhook (the first Shopify writes)

- **Backend:**
  - write module (promoted from the script; `productCreateMedia` doesn't exist in `2026-07`; media per §3.9; `setCreatedProductFiles` as the only `productSet.files` path);
  - `orderHistoryCheck` (§3.10);
  - `apply_artwork` S1–S8 with write-ahead events and recovery (§4.2);
  - verify and fingerprint;
  - `webhooks.products.update` and `webhooks.products.delete` (E5; the TOML change and any dev-app config deploy need a separate approval);
  - conflict resolution: overwrite / accept / detach.
- **UI:** confirm dialog; application detail with live steps, history, Retry/Resume, Resolve conflict.
- **Shopify API:** `stagedUploadsCreate`, `productSet` (DRAFT; `files` only for created products), `productUpdate(media:)` (append), `metafieldsSet`, `tagsAdd`, reads of `product`, `productVariants`, `orders`, `shop.createdAt` and `currentAppInstallation.accessScopes`; webhook subscriptions in `shopify.app.toml` (dev app, separate approval).
- **Tests:** T-APPLY, T-REC, T-WH, T-ORD-1..2, T-AUD-1..2, T-MEDIA, T-OH.
- **Then, with a separate approval:** a dev-store run adopting Daily Mood Club Mug (backup first), and one created product.

### Phase 6.5: Update, revert, restore, discard

- **Backend:** update to a newer version (same base, or a validated rebase); revert; Data restore and Re-upload original image (adopted); Discard draft (created only); detach.
- **Tests:** T-UPD, T-ORD-3..4, T-ADOPT-4, T-RESTORE, T-DISC.

### 7.7 Test plan

All Shopify interaction in automated tests goes through a **mocked GraphQL client** that records every call. Any real network call fails the test (existing harness pattern). Each test also asserts that no mutation outside the write module was called.

| ID | Test |
|---|---|
| **T-DB-1** | Unique `(shop, shopifyProductId)` and `(shop, artworkId, baseKey)` |
| T-DB-2 | `currentArtworkVersionId` restricts deleting the version; `adoptionBackupFileId` restricts deleting the backup file |
| T-DB-3 | `ApplicationEvent` UPDATE and DELETE rejected by the trigger; purge allowed |
| T-DB-4 | Shop isolation: another shop can't read or act on an application |
| T-DB-5 | `deleteStudioDataForShop` removes applications and events |
| T-DB-6 | Duplicate webhook id → one event |
| **T-GUARD-1** | Every write function throws for: flag off; shop not allow-listed; allow-listed production domain; it passes only for the dev store |
| T-GUARD-2 | Source scan: Studio code outside the write module contains no `productSet`, `productUpdate`, `productDelete`, `metafieldsSet`, `stagedUploadsCreate`, `tagsAdd`; inside the write module, only `setCreatedProductFiles` builds a `productSet` input with `files`; no Studio code contains `fileUpdate` or `fileDelete` |
| T-GUARD-3 | The apply job for a non-allowed shop fails at S1 with no Shopify call |
| **T-ED-1** | Manual editor loader marks a managed template read-only |
| T-ED-2 | Manual editor action refuses save of a managed template (403); config unchanged in the DB; no metafield call |
| T-ED-3 | Manual editor action refuses delete of a managed template; designs untouched |
| T-ED-4 | "Add product" refuses a product that has an application |
| T-ED-5 | Unmanaged templates still save and delete as today (regression) |
| **T-PAY-1** | Payload snapshot for the mug (3 variants, 4 views); hash stable across runs and key order |
| T-PAY-2 | The storefront metafield value never contains `artworkFileId`, storage keys or signed URLs |
| T-PAY-3 | Gallery order follows view `sortOrder` then variant `sortOrder` |
| **T-VAL-1..6** | Refuses: a draft version; an unlocked base or profile; missing mockups; a disabled variant; a handle used by another product; a foreign-shop version |
| **T-SKU-1** | Created product: generated SKUs follow the format; duplicate within the payload refused |
| T-SKU-2 | Store-wide hit on another product's variant → refused with the product named |
| T-SKU-3 | Adopted product, two cases. **(a) No variant change:** the S4 `productSet` has **no `variants` key**, so no SKU or variant is sent at all. **(b) A variant field changes** (for example a barcode via the form): S4 sends the **complete** variant list, every existing variant id present, every SKU byte-identical to Shopify's, and no new variant without an id. Both cases: no `files` key. |
| T-SKU-4 | Empty SKU on an adopted product → pre-adoption check fails |
| T-SKU-5 | SKU re-checked in the job (S2): a SKU taken between preview and apply → failed, no `productSet` |
| **T-ADOPT-1** | Pre-adoption check passes for a DRAFT with a matching options set, no designs, no orders |
| T-ADOPT-2 | Refused when: ACTIVE; foreign marker; template with designs; order check `found` **or `unknown`**; unmatched variant; extra variant on either side; any media not `READY`; backup failed |
| T-ADOPT-5 | Mug rules: a selection of exactly {black, navy} matching Shopify {Black, Navy} passes; {white, black, navy} is refused (White not verified); {black} alone is refused (Navy left unmatched); a supplier code differing from `$app:fulfillment` is refused |
| T-ADOPT-6 | Prices: adoption sends no price changes; catalog USD prices are never written; no currency conversion happens (call log has the original prices or no `price` field at all) |
| T-ADOPT-3 | Backup file content equals the mocked product (variants, SKUs, prices, media, metafields); each original image's bytes stored privately with a matching sha256; a failed image download fails the backup and no Shopify write follows; event written before any write; contains no tokens or signed URLs |
| T-ADOPT-4 | Data restore sends the original title, description, tags, SKUs, prices and metafield values on the original variant ids, clears `$app:studio`, and sets the application `detached` |
| **T-RESTORE-1** | **Data restore never removes merchant media:** the call log contains no `productSet` with `files`, no `fileUpdate`, no `fileDelete`, no `productDelete`; afterwards the mocked product still has every original media id |
| T-RESTORE-2 | Data restore also leaves the Studio-added images in place, and its result lists them as "left on the product" |
| T-RESTORE-3 | Re-upload original image: appends from backup bytes (sha256 matches the backup), only when the original id is gone, and never touches other media |
| T-RESTORE-4 | Data restore is refused on drift (fingerprint changed) until confirmed, and is guarded by the dev-store check |
| T-RESTORE-5 | Events say `data_restored` (never "restored" or "gallery restored"); the button reads "Restore product data"; the confirm screen shows the three lists (will be restored, will not be restored, not backed up) |
| **T-RESTORE-6** | **Backup vs restored product:** after a Data restore on a mocked product changed in every restorable field, re-read the product and compare it with the backup field by field. Every **restorable** field equals the backup; every **reference-only** field that differed is listed in the result and left unchanged; an extra variant added after adoption is still present; all images are still present. A restorable field that the mock refuses to change gives `data_restore_incomplete` and keeps the marker. |
| T-RESTORE-7 | **Backup JSON sha256 is verified before Data restore:** a tampered or truncated backup file (sha256 differs from the `adopt_backup` event), or a missing file, refuses with no Shopify call |
| T-RESTORE-8 | **Image sha256 is verified before Re-upload:** a bytes file whose sha256 differs from the backup JSON, or a missing bytes file, refuses with no staged upload and no `productUpdate` |
| **T-APPLY-1** | Create: S1–S8 in order; product DRAFT; marker and metafields set; status `applied`; events for every step |
| T-APPLY-2 | Re-apply with an unchanged payload → no Shopify writes, "already up to date" |
| T-APPLY-3 | Payload changed after preview → confirm refused |
| T-APPLY-4 | ACTIVE product: variant or media change refused; version and metafield update allowed only with confirmation |
| T-APPLY-5 | Media `FAILED`: created product → re-upload once by append, then fail naming the image (the failed item is not removed automatically); adopted product → left in place, recorded, job fails naming it, no removal call |
| **T-MEDIA-1** | **Adopted products never get `productSet` with `files`**: run adopt, update, revert, data restore, retry-after-failure at every step and conflict overwrite on an adopted application; assert that no recorded `productSet` call has a `files` key |
| T-MEDIA-2 | `setCreatedProductFiles` refuses `mode=adopted`; refuses without the separate removal confirmation; refuses a `removeMediaIds` entry that is not Studio-owned (id not in `mediaMap`, or alt tag missing or changed) |
| **T-MEDIA-6** | **A manually added Shopify image survives a Studio gallery update** on a created product: the mocked product has Studio images S1–S3 plus a merchant image M (no tag, not in `mediaMap`). (a) Adding a new mockup appends and never calls `productSet.files`. (b) Removing S2 with confirmation sends `files` = [S1, S3, M] in current order. (c) M whose alt was later edited to contain a fake `[tt:]` tag but whose id is not in `mediaMap` is still preserved. (d) A media list that changes between read and write restarts the read. Afterwards M is present in every case. |
| T-MEDIA-3 | Adopted append: lost response, then retry re-reads by `[tt:]` tag and appends only the missing images; a duplicate that still appears is recorded as `duplicate_media` and not removed |
| T-MEDIA-4 | Adopted update v1 → v2: v2 mockups are appended; v1 Studio images and merchant images remain; the result lists the v1 images left on the product |
| T-MEDIA-5 | Created product: removing a Studio mockup requires the "Permanently delete these Studio images" confirmation; the `files` list still contains every other current image; a post-write check that finds a non-removed id missing records `media_lost` |
| **T-OH-1** | Store created 30 days ago, no `read_all_orders`, clean scan, counts agree, all pages read, 0 orders → `none` |
| T-OH-2 | Store created 58 days ago → `none`; 59 days + 1 h, i.e. beyond `60 − 1` days → `unknown` |
| T-OH-3 | Store older than 60 days without `read_all_orders` → `unknown` (never `none`), even with 0 orders found |
| T-OH-4 | With `read_all_orders`, any store age, complete search, 0 orders → `none` |
| T-OH-5 | A page error, a throttle that isn't recovered, or a stop with `hasNextPage = true` → `unknown` |
| T-OH-6 | `shop.createdAt` unreadable → `unknown`; it is read live on each check (no cache) |
| T-OH-7 | Any order found → `found`; adoption and discard refused for both `found` and `unknown` |
| T-OH-8 | Young store: a visible order with `processedAt` before `shop.createdAt` (imported) → `unknown`; an order older than 59 days → `unknown` |
| T-OH-9 | Young store: `ordersCount` `AT_LEAST` or different from the scanned count → `unknown` |
| T-APPLY-6 | Verification mismatch → `failed: verification` with a diff |
| **T-REC-1..8** | For each of S1–S8: fail at that step, then retry. Asserts: exactly one product, one set of variants, no duplicate media, one template update, events show the failure and the recovery |
| T-REC-9 | Lost `productSet` response on create: the retry finds the product by handle and marker and does not create a second |
| T-REC-10 | Worker dies after `step_started` S6: resume re-reads and finishes; the metafield is written once in effect |
| T-REC-11 | S5 fails (compile error): template unchanged, no S6, status `failed` |
| **T-WH-1** | `products/update` with `updated_at` ≤ `lastShopifyUpdatedAt` → ignored (own write) |
| T-WH-2 | External title or SKU change → `conflict` + `external_change` event; **no Shopify mutation called** |
| T-WH-3 | Webhook during `applying` → recorded only |
| T-WH-4 | Unknown product → ignored; invalid HMAC → 401 (`authenticate.webhook`) |
| T-WH-5 | `products/delete` → status `deleted`, event `product_deleted`, no Shopify call; later actions refused except Detach |
| T-WH-6 | Resolve: overwrite re-applies; accept records the new fingerprint; detach unlinks and leaves Shopify untouched |
| **T-WH-7** | **Detached application:** `products/update` (any change, including to the marker) and `products/delete` deliveries for a product whose application is `detached` only append an `ignored_detached` event: the status stays `detached`, no `conflict` is created, no re-read and no Shopify call is made, and the application is never reactivated |
| T-WH-8 | **Duplicate deliveries, terminal states:** the same `X-Shopify-Webhook-Id` delivered twice, and a new `products/update` after `products/delete`, leave a `deleted` application `deleted` and a `detached` one `detached`; the duplicate adds no second event |
| T-WH-9 | Duplicate `products/update` delivered for an `applied` application: one `external_change` event and one transition to `conflict`, never two |
| **T-ORD-1** | **Version update does not change existing orders:** an order on v1 (design + order webhook + print job) records print-file sha256 A. Apply v2 (different master) to the same product. Re-run the v1 order's print job: the output sha256 is still A, and the file uses the v1 master's checksum |
| T-ORD-2 | After v2: a new design and order on the product prints v2 (sha256 B ≠ A); both orders' manifests name their own version ids |
| T-ORD-3 | Revert to v1 after v2: neither order's print changes; a third order prints v1 |
| T-ORD-4 | A v1 order placed *while* the v2 apply is in progress (between S5 and S6) prints v1: the design was saved against the v1 snapshot |
| **T-AUD-1** | Every event has actor, action, version, product id (when known), payload hash, result and timestamp |
| T-AUD-2 | Failure events contain the Shopify `userErrors` text |
| T-AUD-3 | Redaction: events never contain access tokens, `exp`/`sig` query strings, staged-upload parameters or HMACs (scan of all events in the suite) |
| **T-UPD-1** | Update to v2 on the same base: only template, metafields and new media are written (append for both created and adopted products; no `productSet.files`) |
| T-UPD-2 | Rebase to a new base version with matching options: allowed; non-matching: refused |
| **T-DISC-1** | Discard refused for adopted, ACTIVE, non-dev products and when the order check is `found` **or `unknown`**; allowed for a Studio-created draft with `none`; event recorded |
| Regression | The full existing suite (214 tests) and `npm run check` stay green after each phase |

### Dependencies and risks

| Risk | Mitigation |
|---|---|
| `productSet(files:)` deletes omitted media (verified 6.1) | Adding is append-only everywhere; `productSet.files` only for confirmed removal of Studio-owned media on created products, built from a fresh read that keeps every other image (T-MEDIA-1/2/6); never on adopted |
| Imported orders hidden by the 60-day window | Path 2 disabled until V1 proves the window basis; otherwise `unknown` (T-OH-2/8/9) |
| `productCreateMedia` gone in `2026-07` | Not used |
| Webhook subscription may need a dev-app config deploy | Checked in 6.1; done only with approval; production configs untouched |
| Echo of our own writes in `products/update` | `updated_at` comparison and `applying` state (T-WH-1, T-WH-3) |
| Race: a person edits during apply | Verify step + fingerprint; webhook marks conflict |
| SKU races | Re-check in S2; verify after |
| No safe detach for adopted products | Append-only; data restore keeps all images; image bytes backed up; Studio images left after a restore are listed for manual removal |
| `read_orders` 60-day window | §3.10 three-valued check; `read_all_orders` needed for older stores (scope change, separate approval) |
| Media processing time | Background job, timeout, Resume |
| No staff identity | D7; actor type recorded anyway |
| `deleteTemplate` cascades designs (existing) | Managed templates can't be deleted (R6); general fix outside M6 |

---

## 8. Decisions (approved in revision 2; D6 and D12 updated in revision 3)

| # | Decision | Revised recommendation |
|---|---|---|
| **D1** | One Shopify product = one artwork (current version); many artworks on one product out of scope | Yes (unchanged) |
| **D2** | Mug pilot target | **Adopt** Daily Mood Club Mug, only after the full pre-adoption check and backup in §3.7 pass (read-only report in 6.1, backup + adoption in 6.4 with a separate go-ahead) |
| **D3** | ACTIVE products: only version and metafield updates after confirmation; never automatic variant or media replacement | Yes (unchanged) |
| **D4** | "Discard draft" may `productDelete` Studio-created drafts with no orders, dev store only | Yes, typed confirmation |
| **D5** | Storefront preview image via product media (no new scope), not Shopify Files | Yes |
| **D6** | `products/update` → conflict only, never syncs back; `products/delete` → status `deleted` (E5) | Both in the 6.4 design; the TOML change and any dev-app config deploy need separate approval |
| **D7** | Actor: staff id from the session token if 6.1 confirms it; else actor type only | Yes |
| **D8** | No metaobjects in M6 | Yes (unchanged) |
| **D9** | Declare `$app:studio` and `$app:fulfillment` in `shopify.app.toml` (dev app config only) | Yes, in 6.4, together with the webhook change |
| **D10** | Phase 6.1 creates and deletes one throwaway DRAFT product; read-only report on the mug | Approve for 6.1 only |
| **D11** | SKUs: keep existing ones on adopted products; `TT-<ARTKEY>-<BASEKEY>-<VARIANTKEY>` for created ones; store-wide uniqueness check before every variant write | Yes (per R3) |
| ~~D12~~ | ~~Detach existing images on adoption~~ → **replaced by E1** (append-only; no safe detach) | — |
| *New* **D13** | Write allow-list `STUDIO_SHOPIFY_WRITE_SHOPS` (dev `.env` only) plus a hard refusal of the production shop domains | Yes |

### Phases at a glance

| Phase | Shopify writes | Needs approval to start |
|---|---|---|
| 6.1 Spike + mug pre-adoption report | One throwaway draft (create, edit, delete) | D10 |
| 6.2 Data model | None (dev DB migration) | Migration go-ahead |
| 6.3 Guards, editor lock, prepare/preview, backup builder | None | — |
| 6.4 Apply job + webhooks (update + delete) | Yes, dev store only; mug adoption (Black + Navy) by separate go-ahead | Separate approval for the first real apply and for the dev-app config change |
| 6.5 Update / revert / restore / discard | Yes, dev store only | — |

## 9. Approval record and conditions (2026-12-13)

**Approved:** the Milestone 6 architecture and D1–D13 as in revision 2, subject to the conditions C1–C3. **Phase 6.1 only.** In 6.1: create, edit and delete exactly one throwaway DRAFT product on the dev store; read-only inspection of Daily Mood Club Mug; no change to the mug.

**Not approved yet:** the Phase 6.2 migration; Phase 6.4 Shopify application writes; adopting Daily Mood Club Mug; any dev app configuration deployment; any production store operation.

**Conditions (mandatory before Phase 6.4):**

- **C1, order history.**
  - `read_orders` covers only the last 60 days by default. Older orders need `read_all_orders`, which extends `read_orders` and must be declared in the app's scopes and approved on the store.
  - The order check returns `none` / `found` / `unknown`. An incomplete search is `unknown`, never `none`.
  - Adoption and Discard draft are refused unless the result is `none`.
  - Adding `read_all_orders` is a scope change (TOML plus approval). It needs Ryan's separate approval, and it is not done in 6.1.
- **C2, media.**
  - Don't assume `productUpdate(media:)` replaces the gallery.
  - Phase 6.1 must prove, on the throwaway product, how old media can be detached **without deleting the Shopify Files**, and how the same files can be re-attached for Restore.
  - Note from the docs: `fileUpdate(referencesToAdd/Remove)` is the documented way to attach and detach existing files, but it needs `write_files` or `write_themes`, which the app doesn't have.
- **C3, configuration.** Any `shopify.app.toml` change or dev app configuration deployment found necessary during 6.1 stops for separate approval.

## 10. Revision 3: Phase 6.1 outcome and decisions E1–E6 (2026-12-13)

**Approved in principle by Ryan, with the required changes below now in the design.** Still not approved: Phase 6.2 migration, Phase 6.4 Shopify writes, mug adoption, any TOML change or app configuration deploy, any production operation.

| # | Decision (as approved) | Where in the design |
|---|---|---|
| **E1** | Adopted products: options B + C. Never delete existing merchant images; append Studio mockups with `productUpdate(media:)`; back up the original image bytes privately. No safe detach is proven, so Restore keeps all existing **and** Studio-added media. **Data restore** is distinct from **full gallery restore**, which is not supported. | §3.2, §3.7 Steps B/C, §3.9, §4.2, §6; T-ADOPT-3/4, T-RESTORE-1..5, T-MEDIA-3/4 |
| **E2** | `none` only when (store `createdAt`, read live, is inside the 60-day window with a 1-day margin **or** `read_all_orders` is granted) **and** the paginated `product_id` search completed **and** found 0. Anything incomplete or uncertain is `unknown`. Older stores need `read_all_orders`. | §3.10; T-OH-1..7, T-ADOPT-2, T-DISC-1 |
| **E3** | Mug: exactly Black and Navy. White is not added until its supplier code is verified. | §3.7 Step A and Step C; T-ADOPT-5 |
| **E4** | Dev store stays VND. The mug's prices are preserved; no automatic USD→VND conversion. | §3.7 Step A (Prices) and Step C; T-ADOPT-6 |
| **E5** | `products/update` **and** `products/delete` are in the 6.4 design. TOML changes and dev-app config deploys need separate approval. | §3.6, §7 (6.4), D6; T-WH-1..6 |
| **E6** | Never send `productSet.files` for adopted products; append-only media on them; never claim Studio can delete its media from an adopted gallery. | §3.9 (single code path `setCreatedProductFiles`), §4.2 S3/S4; T-MEDIA-1/2, T-GUARD-2 |

### Change summary (revision 2 → 3)

- **New §3.9 Media rules**: created vs adopted products; `productSet.files` only through `setCreatedProductFiles` (created products, complete list); adopted = append-only; duplicates and FAILED media on adopted products are recorded and left in place.
- **New §3.10 Order history check**: the three-valued algorithm with the live `shop.createdAt` rule, the one-day margin and full pagination; evidence is stored in events; it re-runs right before the write.
- **§3.4**: replaced the unverified notes with the 6.1 facts (`productSet.files` deletes omitted media; `productUpdate(media:)` appends; `productCreateMedia` gone in `2026-07`; no safe detach without `write_files`/`read_files`). Adopted products keep their existing `artworkUrl`.
- **§3.7 adoption**:
  - Orders row points to §3.10.
  - Variants must match exactly (mug: Black + Navy; White refused).
  - New Prices row (kept, no conversion).
  - Media row: never removed.
  - Backup now includes image bytes (`studio_shopify_backup_image`) and must be verified before the first write.
  - Restore split into **Data restore** (supported, no `files`, keeps every image), **Full gallery restore** (not supported) and **Re-upload original image** (from backup, new id).
  - Step C: append mockups; `variants` only when changed (then the complete list); prices kept.
- **§3.6 / D6**: `products/delete` included (status `deleted`, later actions refused except Detach); both webhooks need separate TOML approval.
- **§4.2 recovery**: S3 split by mode (adopted: re-read, append the missing ones, never remove); S4 never sends `files` for adopted products; rollback for adopted = Data restore, media not rolled back.
- **§5**: `fileUpdate`/`fileDelete` out of scope; new event actions `discard_check`, `product_deleted`, `duplicate_media`, `data_restored`, `original_image_reuploaded` (`restored` dropped).
- **§6 UI**: the preview shows existing images (kept), appended mockups and the order-check evidence; the Data restore wording says images are not removed and lists the Studio images left on the product.
- **§7 plan and tests**: the 6.1 spike is marked done.
  - New tests:
    - **T-MEDIA-1..5** (T-MEDIA-1: no `productSet` with `files` on adopted products, across adopt, update, revert, restore, retry and conflict overwrite);
    - **T-RESTORE-1..5** (T-RESTORE-1: Restore never removes merchant media);
    - **T-OH-1..7**;
    - T-ADOPT-5 (mug Black + Navy);
    - T-ADOPT-6 (no price conversion).
  - Updated tests: T-ADOPT-2/3/4, T-APPLY-5, T-UPD-1, T-WH-5 and T-DISC-1.
- **Risks**: updated for the verified deletion behaviour, the missing detach and the 60-day window.
- **D12** is withdrawn and replaced by E1.

Revision 2 is kept for comparison at `/private/tmp/claude-501/s/937867248365/scratchpad/design-rev2.md` (scratch, not in the repo).

## 11. Revision 4: amendments A1–A5 (2026-12-13)

Ryan reviewed revision 3. Phase 6.2 still needs his separate explicit approval. Nothing beyond this document was changed.

| # | Amendment | Where |
|---|---|---|
| **A1** | Created products: adding mockups is append-only; `productSet.files` only for a **separately confirmed** removal of Studio-owned media. It re-reads all media first. Ownership needs both a `mediaMap` id **and** the matching `[tt:]` tag; anything uncertain is preserved; non-Studio image bytes are backed up first; the read is repeated if the gallery changed; and a post-write check records `media_lost`. | §3.9; T-MEDIA-2, T-MEDIA-5, **T-MEDIA-6** |
| **A2** | Data restore split into **restorable** and **reference-only** fields, covering options, variant option values, barcode, tracked, requires shipping, taxable, cost and weight, handle, status, media and other metafields, plus a *not backed up* list. The UI shows will / will not / not backed up; the button reads "Restore product data". A post-restore comparison with the backup fails as `data_restore_incomplete`. | §3.7 Step B; T-RESTORE-5, **T-RESTORE-6** |
| **A3** | Imported orders: the 60-day window basis (`createdAt` vs `processedAt`) is **not documented**, so hidden imports cannot be ruled out. The store-age path now also needs a clean full scan (nothing before `shop.createdAt`, nothing older than 59 days) and `ordersCount` EXACT and equal to the scan, **and** is **off until verification spike V1** (one back-dated test order on the dev store; needs separate approval; no new scopes). Until then the result is `unknown`, so **the mug cannot be adopted** without V1 or `read_all_orders`. | §3.10; T-OH-1/2, **T-OH-8/9** |
| **A4** | T-SKU-3 now covers both S4 cases: no `variants` key when nothing changed; the complete list with every existing id and identical SKUs when something changed. | §7.7 |
| **A5** | Backup JSON and per-image sha256 verified before Data restore and Re-upload; `detached` and `deleted` are terminal for webhooks; duplicate deliveries never change them. | §3.6, §3.7; **T-RESTORE-7/8**, **T-WH-7/8/9** |

**New decision for Ryan: E7.** To unblock mug adoption, approve **either** V1 (one back-dated test order on the dev store, created and deleted, using the existing `write_orders` scope) **or** a request for `read_all_orders` (TOML scope change, dev-app config deploy, store approval). **Recommendation: V1**, because it needs no scope change and tells us whether Path 2 is safe for any young store.

Revision 3 is kept for comparison at `/private/tmp/claude-501/s/937867248365/scratchpad/design-rev3.md` (scratch, not in the repo).

## 12. Revision 5: V1 evidence and implementation decisions (2026-12-14)

### 12.1 Order history Path 2 after V1

- **Evidence (V1, [spike report §6](PHASE_6_1_SPIKE_REPORT.md)):**
  - test order #1013 was created with `orderCreate`, with `createdAt` = now and `processedAt` = now − 90 days;
  - it was visible in the unfiltered `orders` scan, in the `product_id:` search and in `ordersCount` (EXACT);
  - it was then deleted, and the deletion verified.
  
  For this order, visibility to `read_orders` follows `createdAt`. **Only `orderCreate` was tested.** Third-party import mechanisms were not.
- **Path 2 is enabled, with every condition kept:**
  1. `shop.createdAt`, read live, is later than `now − 59 days`.
  2. A full unfiltered `status:any` scan is completed to the last page.
  3. No visible order has `createdAt` **or** `processedAt` earlier than `shop.createdAt`. This is conservative: visible imported history makes the result `unknown`.
  4. No visible order is older than 59 days, by `createdAt` or `processedAt`.
  5. `ordersCount(limit: null)` is EXACT and equals the scanned count.
  6. The `product_id` search runs to the last page with zero hits.
- Anything incomplete, inconsistent or unreadable gives `unknown`. Stores older than 59 days without `read_all_orders` always give `unknown`.
- The evidence stored in the event names the rule version (`order-history/v1-createdAt`), so a later change in Shopify behaviour can be traced.

### 12.2 Implementation decisions (no approved decision changed)

| # | Decision | Rationale |
|---|---|---|
| I1 | The write guard needs **both** a code constant `STUDIO_DEV_WRITE_SHOPS = ["typetees-development.myshopify.com"]` **and** the env allow-list `STUDIO_SHOPIFY_WRITE_SHOPS`, plus `STUDIO_ENABLED=true`. Known production domains are refused first. | Ryan: "do not rely only on environment labels". |
| I2 | One Admin client wrapper (`studio/shopify/admin.server.ts`): every Studio GraphQL call goes through it. Mutations are classified by name; any mutation calls the guard; and its logs never contain variables or URLs. | One choke point for the guard and redaction (T-GUARD). |
| I3 | `ProductApplication.status`: `draft` → `prepared` → `applying` → `applied` \| `failed` \| `conflict`; terminal `deleted`, `detached`, `discarded`. A DB CHECK constraint lists the values. | Status validation in the DB. |
| I4 | `ApplicationEvent` is append-only through a trigger, with the existing `typetees.studio_purge` flag for shop redaction. `dedupeKey` (unique, nullable) makes webhook deliveries and job steps idempotent. | A5, T-WH-8. |
| I5 | Job type `apply_artwork`, `dedupeKey = apply:<applicationId>`. The same job handles create, adopt, update and revert: the target version comes from the prepared payload. Data restore and discard run in the request (one short write each), with the same guards and events. | Reuses the queue; one apply path. |
| I6 | Webhook route files (`webhooks.products.update`, `webhooks.products.delete`) are implemented and tested. **The TOML subscription is prepared but not applied** (C3). Until it is approved, the drift check before every write is the only detection. | C3, E5. |
| I7 | Mockup upload: staged upload of the private render, then `productUpdate(media:)` append (created and adopted). The creating `productSet` carries no files. | Simpler and safer than A1 allows: one media path, no `files` on any product except confirmed Studio-media removal. |
| I8 | Studio-media removal on created products (`setCreatedProductFiles`) is implemented in the service and tested, but **not exposed in the UI** in M6. | Not needed for the M6 workflow; it avoids the residual race (§3.9). Recorded as optional. |
| I9 | Metafield `$app:studio` and `$app:fulfillment` are written without TOML definitions, which 6.1 W7 proved works. The definitions (D9) stay prepared for the same approved TOML change as the webhooks. | C3. |
| I10 | Actor: the staff id comes from `sessionToken.sub` when present; jobs record the confirming actor. | D7. |
| I11 | Adopted products: no `variants` key in `productSet` unless a variant field changes (A4). In M6 the UI offers no variant field edits on adopted products, so adoption never sends variants. | A4, E4. |

## Sources

- [productSet](https://shopify.dev/docs/api/admin-graphql/latest/mutations/productSet), [ProductSetInput](https://shopify.dev/docs/api/admin-graphql/latest/input-objects/ProductSetInput), [FileSetInput](https://shopify.dev/docs/api/admin-graphql/latest/input-objects/FileSetInput)
- [productCreateMedia (deprecated)](https://shopify.dev/docs/api/admin-graphql/latest/mutations/productCreateMedia), [productUpdate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/productUpdate)
- [Manage media for products](https://shopify.dev/docs/apps/build/product-merchandising/products-and-collections/manage-media), [stagedUploadsCreate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/stageduploadscreate), [fileCreate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/fileCreate)
- [About metaobjects](https://shopify.dev/docs/apps/build/metaobjects), [Manage metaobject definitions](https://shopify.dev/docs/apps/build/metaobjects/manage-metaobject-definitions)
- [Shopify community: imported orders' created_at vs processed_at (2020, anecdotal)](https://community.shopify.com/t/some-archived-imported-orders-not-returned-from-orders-api/74121/4), [Order object (createdAt, processedAt)](https://shopify.dev/docs/api/admin-graphql/latest/objects/Order)
- [Manage access scopes](https://shopify.dev/docs/apps/build/authentication-authorization/manage-access-scopes) (`read_all_orders`), [orders query](https://shopify.dev/docs/api/admin-graphql/latest/queries/orders), [fileUpdate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/fileUpdate)
- Forum (lower confidence): [productSet replaces the file list / dropped images](https://community.shopify.dev/t/productset-mutation-issue-images-are-deleted-or-restored-with-each-mutation-execution/14324)
