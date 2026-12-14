# Phase 6.1: Shopify spike and Daily Mood Club Mug pre-adoption report

Date: 2026-12-13. Store: `typetees-development.myshopify.com` only. API version `2026-07`.
Scope approved by Ryan: Phase 6.1 only; create, edit and delete exactly one throwaway DRAFT product; read-only inspection of Daily Mood Club Mug.

**What was done:** one throwaway product was created, edited and deleted. The mug was only read.
- No change to `shopify.app.toml`, scopes or app configuration.
- No migration and no database writes.
- No commit and no push.
- The spike scripts are in `apps/typetees-customizer/scripts/studio/spike-6.1/` (untracked, not committed).

Two things stop Phase 6.4 as designed. Both need decisions (§4):
1. **Media cannot be detached without being deleted** with the app's current scopes (C2).
2. **The mug's order history can't be proven complete** under the strict C1 rule (no `read_all_orders`). The store is only 2 days old, though (§3).

---

## 1. Environment notes

- The Cloudflare quick tunnel from this morning had expired ("Tunnel not found"), and the stored offline token had expired.
  - I replaced the tunnel I had started (new URL `suffered-concerts-counts-herb.trycloudflare.com`).
  - I restarted `shopify app dev --config shopify.app.toml` in the same Terminal window. No password was asked this time.
  - Opening the app in the admin then refreshed the token.
  - These are dev-only processes I had started myself.
- **Granted scopes (verified live):** `read_orders, write_orders, read_products, write_products, read_app_proxy, write_app_proxy`. There is **no** `read_all_orders`, `read_files` or `write_files`.

## 2. Spike results (throwaway product)

Product `gid://shopify/Product/15630134083956`, handle `studio-spike-61-1797141619820`, DRAFT, with 2 variants and 3 test images (local mockup renders). **Deleted at the end; a search for the handle afterwards finds nothing (verified).**

| # | Test | Result |
|---|---|---|
| W1 | `stagedUploadsCreate` (resource `IMAGE`) + upload of 3 private files, with `write_products` only | **Works.** Staged-upload credentials were never logged. |
| W2 | `productSet(synchronous)` creating a DRAFT with `files`, variants/SKUs and a `$app:studio` metafield | **Works.** Media `READY` in seconds. The metafield namespace resolves to `app--458746953729`. |
| W3 | `productSet` with `files = [B by id, C new]` (A omitted) | B kept with the **same id**, C added. **A was removed from the product.** |
| W4 | Re-attach A with `productSet files=[A,B,C by id]` | **Failed: "Media ids [62541051691380] do not exist".** Omitting a file from `productSet.files` **deletes** it; it is not just detached. |
| W5 | `productUpdate(product, media:[1 new])` | **Appends** (2 → 3 images). It does not replace. |
| W6 | `productSet` with title only (no `files`, no `variants`) | Media and variants **untouched**. |
| W7 | `metafieldsSet` `$app:studio` with no TOML definition | **Works.** |
| R | `productVariants(query: "sku:'…'")`, `orders(query: "product_id:…")` | Both work. The product_id filter is proven by a control query: it found the Snowboard's orders #1001–#1005. |
| W9 | `productDelete(synchronous)` | The product is deleted. Whether its images survive as Files **can't be checked**: reading Files needs `read_files`, which the app lacks (`files` query → ACCESS_DENIED). |
| Schema | Mutations present in `2026-07` | `productSet`, `productUpdate(product, media, identifier)`, `productReorderMedia`, `productDelete`, `fileCreate`, `fileUpdate`, `fileDelete`, `productVariantAppendMedia/DetachMedia`. `productCreateMedia`, `productDeleteMedia` and `productUpdateMedia` **no longer exist** in this version. `FileSetInput` has an `id` field (keep an existing file by id). |
| Token | Staff id for the audit actor (D7) | Confirmed in the library source: `authenticate.admin` returns the decoded session-token payload as `sessionToken` (with `sub`) for embedded apps (`AppDistribution.SingleMerchant`). Not observed live. |
| Webhooks | Does `products/update` in `shopify.app.toml` apply under `shopify app dev`? | **Not verified.** The docs say TOML subscription changes take effect with `shopify app deploy`. A forum answer says `app dev` applies config to the dev preview. **Stopped here per C3:** no TOML change was made. |

### What this means for the design (C2)

- **`productSet(files:)` is a full replacement that deletes omitted media.** Every `productSet` that includes `files` must list **every** image to keep (by id), or those images are destroyed. Studio code must never send a partial `files` list.
- **Detaching without deleting** is only documented through `fileUpdate(referencesToRemove/referencesToAdd)`. That needs `write_files` (or `write_themes`), and checking that a file survived needs `read_files`. **With the current scopes, "detach old images and re-attach them on Restore" (D12) is not possible.**
- **Safe primitives that exist today:** append with `productUpdate(media:)`, keep by id in `productSet(files:)`, and reorder with `productReorderMedia` (not yet tested).

## 3. Daily Mood Club Mug: pre-adoption report (read only, nothing changed)

The mug's `updatedAt` is still `2026-12-13T01:44:48Z` after the spike (verified unchanged).

| Check (§3.7) | Finding | Result |
|---|---|---|
| Store | `typetees-development` | Pass |
| Product | `gid://shopify/Product/15626739679604`, handle `daily-mood-club-mug`, **DRAFT**, created 2026-12-12 | Pass |
| Ownership | No `$app:studio` metafield | Pass |
| Local template | `CustomizerTemplate` `cmxk354iv…`, enabled, `artworkVersionId = null`, **0 designs** | Pass |
| Orders | 0 orders found by `product_id` and by each SKU. **But `read_all_orders` is not granted**, so under C1 the result is **`unknown`**. The store itself was created 2026-12-11 (2 days ago); the oldest visible order is #1001 from the same day; `ordersCount` = 12 (EXACT). | **Blocked under C1 as written** (see decision E2) |
| Options and variants | Shopify has **Color: Black, Navy** (2 variants). The Studio base has **White, Black, Navy**. Black and Navy match the base's supplier codes (JSI85I, OBKU2B) and the `$app:fulfillment` map. **White has no Shopify variant**, and its base supplier code is the placeholder `PILOT-WHITE` (not a verified PrintDoors code). | Black/Navy pass. White would be a **new** variant (see E3) |
| SKUs | `TT-MUG-BLACK`, `TT-MUG-NAVY`: present, and each used only by this product (store-wide lookup) | Pass (kept as is per D11) |
| Prices and cost | Price **26**, cost **8.0**, store currency **VND**. The launch catalog and the `$app:fulfillment` costs (7.6) are USD. | Not blocking for dev; flagged (E4) |
| Media | 2 images, both READY, 1600 px: "personalized example 1/2". No variant images. | See E1: replacing them would **delete** them |
| Metafields | `$app:customizer` (1,551 B), `$app:fulfillment` (495 B). The fulfillment master sha256 `3cbb4a1d…9621819` **equals** the Studio artwork v1 master (same artwork). | Pass. No other namespaces visible to the app. |
| Other | Tags: customizable, daily-mood-club, launch-2026, mug, personalized; vendor Typetees; type Mugs; description 440 B | Recorded |

**Backup readiness:** everything the backup in §3.7 needs is readable with current scopes:
- product fields, options, variants (SKU, price, cost, weight, policy);
- media ids, alt text and CDN URLs;
- both metafields;
- the local template.

**Not yet captured:** the image bytes. That is needed if images can't be detached (E1).

**Verdict:** the mug is a good adoption candidate (same artwork, no designs, unique SKUs). Adoption is **not possible yet**, because of order completeness (C1) and media handling (C2). Nothing was changed on the mug.

## 4. Decisions needed before Phase 6.2 / 6.4

| # | Decision | Options | Recommendation |
|---|---|---|---|
| **E1** (replaces D12) | How adoption treats the mug's existing images | **(a)** Add `read_files` + `write_files` (TOML scope change, dev-app config deploy, re-approval), then re-spike `fileUpdate` detach/re-attach. **(b)** Never remove existing images in M6: append the Studio mockups with `productUpdate(media:)`, optionally reorder. "Restore" then only removes the images Studio added (ours). **(c)** As (b), plus back up the original image **bytes** to private storage so a lost image can be re-uploaded (new id, same pixels). | **(b) + (c)**: no new scopes, nothing of the merchant's is ever deleted. Revisit (a) if a "replace gallery" feature is needed. |
| **E2** (refines C1) | Proving "no orders" for the mug | **(a)** Request `read_all_orders` (TOML scope change + config deploy + approval). **(b)** Accept `none` when the **store was created inside the `read_orders` window** (shop `createdAt` later than now − 60 days, with a 1-day margin) and the search ran to the last page. Otherwise `unknown`. | **(b)** for the dev store (created 2026-12-11): it's provably complete. Keep (a) as the rule for any store older than 60 days. |
| **E3** | Mug variants | **(a)** Apply Black + Navy only, matching the existing product. **(b)** Also add White, which needs a verified PrintDoors code first. | **(a)** |
| **E4** | Dev store currency is VND while the catalog is USD | Leave prices as they are on adoption (D11 keeps them), or change the dev store currency | Leave as is; note it for production. |
| **E5** | `products/update` webhook subscription | Needs a TOML change and probably `shopify app deploy` of the **dev** app config (C3) | Approve separately when 6.4 starts |
| **E6** | `productSet` deletes omitted media | Design rule: Studio never sends `productSet.files` on adopted products; media changes only through append, reorder, and deletion of Studio's own media ids | Add to the design (rule + tests) |

## 5. Design changes this spike forces (to add to revision 3 when approved)

1. **Media:**
   - adoption appends and never removes merchant images (E1);
   - `productSet.files` is used only on products Studio created, and always lists every media id to keep (E6, new tests T-MEDIA-1..3);
   - `productCreateMedia` is gone in `2026-07`; use `productUpdate(media:)`.
2. **Order check:** three-valued, with the shop-age rule (E2). Test that an old store without `read_all_orders` returns `unknown`.
3. **Backup:** includes image bytes (private storage), as well as everything in §3.7.
4. **Discard draft:** deleting a product deletes its images. Fine for Studio-created drafts (only our own mockups). Never allowed on adopted products (already the rule).
5. **Variants:** the application's variant selection must match the product exactly on adoption (Black + Navy for the mug).

## Sources

- [productSet](https://shopify.dev/docs/api/admin-graphql/latest/mutations/productSet), [FileSetInput](https://shopify.dev/docs/api/admin-graphql/latest/input-objects/FileSetInput), [fileUpdate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/fileUpdate)
- [Manage media for products](https://shopify.dev/docs/apps/build/product-merchandising/products-and-collections/manage-media)
- [Manage access scopes (`read_all_orders`)](https://shopify.dev/docs/apps/build/authentication-authorization/manage-access-scopes), [orders query](https://shopify.dev/docs/api/admin-graphql/latest/queries/orders)
- [Manage webhook subscriptions](https://shopify.dev/docs/apps/build/webhooks/subscribe), [forum: app dev and TOML webhooks](https://community.shopify.dev/t/inquiry-about-localhost-workflow-with-webhook-toml-config/22590)

---

## 6. Spike V1: is a back-dated order visible to `read_orders`? (2026-12-13)

Approved by Ryan on 2026-12-13 with these limits: dev store only; one temporary DRAFT product and one test order; delete-order permission verified first; the order deleted and its deletion verified. No change to the mug, the database, the TOML, the scopes or the app configuration. Script: `scripts/studio/spike-6.1/v1-orders.ts` (untracked). The app token was used throughout (`read_orders`, `write_orders`, `write_products`).

### 6.1 Delete permission (checked before any write)

| Check | Result |
|---|---|
| Granted scopes | `read_orders, write_orders, read_products, write_products, read_app_proxy, write_app_proxy` |
| Staff permissions (`currentStaffMember`) | **Cannot be read**: it needs `read_users`, which is only available on Plus/Advanced stores or finance apps. The app uses an **offline** token (no user is attached: `isOnline=false`, `userId=null`). |
| `orderDelete` probe on a non-existent id (`gid://shopify/Order/1`) | `userErrors: NOT_FOUND "Order does not exist"`, **not** `ACCESS_DENIED`. The token passes `orderDelete` authorization. Nothing was deleted. |

**Conclusion:** the app's token is authorized for `orderDelete`. A staff member's `delete_orders` permission can't be inspected with the current scopes, and it doesn't apply to an offline token. As a fallback, the store owner (Ryan) could delete the order in Shopify admin. The test order was then created.

### 6.2 Timeline and results

| Time (UTC) | Step | Result |
|---|---|---|
| 07:18 | Baseline | 12 orders visible (#1001–#1012) |
| 07:18:25 | Temporary product | `gid://shopify/Product/15630262665588`, handle `studio-v1-1797146305289`, DRAFT, 1 variant `TT-SPIKE-V1` |
| 07:18:26 | `orderCreate` | `gid://shopify/Order/12887113793908`, **#1013**, `test: true`, financial status PENDING, no receipt, inventory bypassed. **`createdAt` = 2026-12-13T07:18:26Z; `processedAt` = 2026-09-14T07:18:26Z (90 days back)** |
| +5 s | Read-back R1 | Unfiltered `orders(status:any)`: **13, test order included**, and it is the oldest by `processedAt`. `product_id:` search: **1 hit (the test order)**. `ordersCount`: **13, EXACT**. Direct `order(id:)`: found. |
| +30 s | Read-back R2 | Same as R1 |
| 07:19 | `orderDelete` | `deletedId` = the test order id, no user errors |
| +3 s | Verify order deletion | `order(id:)` → **null**; unfiltered scan → **not present** |
| 07:19 | `productDelete` | Deleted; `product(id:)` → **null** |
| 07:19 | Final state | 12 orders visible, `ordersCount` 12 EXACT. Same as baseline. |

### 6.3 What this shows

- An order whose `processedAt` is **90 days in the past** (outside the 60-day window) but whose `createdAt` is now **is fully visible** to the `read_orders` token, in all three checks and immediately. For API-created (imported) orders, the window therefore follows **`createdAt` (when the order was created or imported in Shopify)**, not the original `processedAt`.
- Consequence for §3.10 Path 2: a store created inside the window cannot hold an order whose `createdAt` is outside the window. An imported order is created in this store, so its `createdAt` is at or after `shop.createdAt`. **Every order in such a store is visible to `read_orders`.**
- Path 2 conditions 3 and 4 (no visible order before `shop.createdAt` or older than 59 days; `ordersCount` EXACT and equal to the scan) remain as defence in depth. Note that condition 3 would turn a store with visible imported history into `unknown`. That is conservative, and we can keep it or relax it to check `createdAt` only.

### 6.4 Limits of this test

- **One data point,** on a `test: true` order created through `orderCreate`. Imports by migration apps use the same API, so the same behaviour is expected, but it has not been tested with other import routes. Shopify does not document the rule.
- The cut-off at **`createdAt` older than 60 days** could not be observed, because the store is 2 days old. This doesn't matter for Path 2, which only applies to stores younger than 59 days.
- **Side effect:** the test order used order number **#1013**. Shopify does not reuse numbers, so the next real order will be #1014. This is a gap in numbering on the dev store only.
- No customer, email, payment, fulfilment or inventory change was made. The mug was not touched.

### 6.5 Status

V1 is **complete**: the test order and the product are deleted and verified gone. **Path 2 stays disabled until Ryan reviews these results.** Phase 6.2 has not started.
