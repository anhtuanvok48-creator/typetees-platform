# Milestone 6: live test checklist (development store)

Store: `typetees-development.myshopify.com` only (currency VND). Prepared 2026-12-14 on commit `0a676ef`. Each stage needs Ryan's approval before its first Shopify write.

## Stage 1: readiness (done, no writes)

| Check | Result |
|---|---|
| Git | `feat/studio-mockup-engine` = `origin` = `0a676ef`; only Ryan's `CLAUDE.md` change is uncommitted |
| Write guard | Code allow-list = dev store only; production store refused first; env `STUDIO_SHOPIFY_WRITE_SHOPS` unset, so every write is refused today (UI shows the red notice; route test confirms no Shopify call) |
| GraphQL vs live schema | All 16 Studio operations (7 reads, 9 writes) and the 1,089 calls the test suite makes (create, re-apply, update, adopt, conflict, restore, discard, re-upload) validated against the dev store's live `2026-07` schema by introspection: 0 problems |
| Reads on the dev store | Product, SKU, handle and order-history reads run live (mug readiness) |
| Dry run, test product | Validation passes except the write switch: handle `studio-m6-test-mug` free; SKUs `TT-DAILY-MOOD-CLUB-MUG-MUG-11OZ-TWO-TONE-BLACK/-NAVY` free; 8 mockups (4 views × Black, Navy) rendered |
| Files | 24/24 mockups and the print master read back from storage with matching sha256 |
| Background jobs | The worker runs inside the dev app (`shopify app dev`); no failed or stuck jobs; dev session valid and auto-refreshed |
| Backup / restore / discard | Covered by tests (fake Shopify) and schema-validated; not yet run live |

## Stage 2: Studio-created test DRAFT (approved by Ryan 2026-12-14, PASSED)

Store currency changed to USD by Ryan before the test (no price conversion; the mug reads $26.00).

| Step | Result |
|---|---|
| A. `STUDIO_SHOPIFY_WRITE_SHOPS=typetees-development.myshopify.com` in local dev `.env`, dev app restarted | Done 10:40 local |
| Create via Studio UI: "Studio Test Mug (M6)", `studio-m6-test-mug`, $26.00, Black + Navy, 4 views | `gid://shopify/Product/15633627054452`; S1–S8 done in ~20 s, attempt 1/4 |
| Read-back from Shopify | DRAFT; vendor Typetees; type mug; 2 variants with the generated SKUs; 8 images READY in order (view 1–4, Black then Navy) with `[tt:]` tags; 3 `$app` metafields; tag `customizable`; Customizer template created, enabled, linked to v1; fingerprint = Studio's record |
| Re-apply | Identical re-apply is refused by design ("Already applied"). Real update instead: price → $27.00. Price changed, still 8 images (none re-uploaded), still 1 product |
| Shopify Admin | Checked by Ryan ("xong") |
| Discard (typed handle) | Product deleted (`product(id)` → null, no product left with that handle); application `discarded`; template row removed; mug untouched |

Fixed during the test (local, uncommitted): history showed "Queued" for started steps (now "Started"); the preview labelled existing SKUs "New" after an apply (now "Kept"). `npm run check` exit 0, 277 tests.

## Stage 3: adopt Daily Mood Club Mug (approved by Ryan 2026-12-14, PASSED)

Readiness re-run 10:54 local with writes on: **ready, 0 errors.**

**Execution plan (4.3)**
- Shop: `typetees-development.myshopify.com` only. Product: `gid://shopify/Product/15626739679604` ("Daily Mood Club Mug", `daily-mood-club-mug`, DRAFT).
- Selection: artwork Daily Mood Club Mug v1, base mug-11oz-two-tone v1, colours Black (JSI85I) + Navy (OBKU2B), mockup template "Mockups Design glossy white ceramic mug", 4 views, no sample. White is not included.
- Before any write (on Confirm, typed ADOPT): backup JSON of the whole product (fields, variants, metafields, tags, media list) + the bytes of both existing images, stored privately and read back with sha256 check; then the job starts.
- Mutations: `stagedUploadsCreate` + `productUpdate(media:)` to append 8 mockups after the 2 existing images; one `metafieldsSet` for `$app:customizer` (compiled from v1), `$app:studio` (new ownership marker), `$app:fulfillment` (merged: existing keys such as `shipping` and the matching print sha256 kept, `studio` key added); `tagsAdd customizable` (no change if already present). **No `productSet`** (nothing on title, handle, status, prices, variants or SKUs changes), no `productSet.files`, nothing deleted.
- Also in the app database: the mug's Customizer template is updated from v1 and linked to it (previous row saved in the backup).
- Not changed: title, handle, DRAFT status, prices ($26.00), variants, SKUs (`TT-MUG-BLACK`, `TT-MUG-NAVY`), the 2 existing images.
- Verification: S8 read-back (fingerprint, 10 images: 2 original first, then 8 Studio; 3 metafields; tag), then my own read-back, then Ryan in Shopify Admin.
- Recovery: "Restore product data" puts back the backed-up metafields, tags and template, removes the marker and detaches; the 8 Studio images stay and are listed for removal by hand in Admin (the app cannot delete media on adopted products, by design). Original images are never touched; if one were lost it can be re-uploaded from the verified backup.
- Expected final state: product still DRAFT with the same data, 10 images, Studio status **Adopted · Applied**.
- After that (no write): open the Restore preview to show what a restore would do.

**Result (10:58–10:59 local)**

| Check | Result |
|---|---|
| Backup | Written before any write (`adopt_backup` event, sha256 `8598fed2fc69…`); read back and verified: product, 2 variants, both original images with bytes + sha256, both old metafields, the Customizer template row; "not backed up" list recorded (inventory, channels, collections, SEO, category, template suffix, variant images, selling plans) |
| Job | S1–S8 done, attempt 1/4; no `productSet` sent |
| Shopify read-back | Title, handle, DRAFT, vendor, type "Mugs", description unchanged; Black `TT-MUG-BLACK` $26.00, Navy `TT-MUG-NAVY` $26.00 unchanged; 10 images READY: the 2 originals first (same ids), then 8 Studio mockups in order; tags unchanged (`customizable` was already there); metafields customizer + fulfillment updated, `studio` marker added; fulfillment kept `shipping`, `url`, `supplier`, `productId`, `variants`, `areas`, added `studio`; fingerprint = Studio's record |
| App database | Mug Customizer template linked to artwork v1, enabled, 0 designs |
| Restore preview (no write) | Will restore `$app:customizer`, `$app:fulfillment`; 8 Studio images stay (remove by hand); not-backed-up list shown |

## Stage 4: webhooks (approved by Ryan 2026-12-14, PASSED)

Add `products/update` and `products/delete` subscriptions to `shopify.app.toml`, deploy the dev app config only, then edit the adopted mug's title in Shopify Admin and check Studio shows **Conflict**.

**Result (11:07–11:12 local)**

| Check | Result |
|---|---|
| Config | `products/update` and `products/delete` added to `shopify.app.toml` only; `shopify app dev` synced the dev preview ("Updated dev preview"), no deploy, no scope change; production TOML untouched (parity test now treats these two as dev-only) |
| Conflict | Mug title edited in Admin → webhook arrived within seconds → Studio status Conflict, banner "Changed in Shopify: title"; nothing written back to Shopify |
| Accept | Accept → status applied; title restored → Conflict naming only `title` → Accept → applied |
| Bug found and fixed | First conflict also named `metafield:customizer`. Cause: the audit log redacts URL query strings, so the stored snapshot never matched the live metafield. Snapshots now keep sha256 hashes of the metafields, and Accept records a fresh snapshot. Regression test added; `npm run check` 278/278 |

## Stage 5: update to artwork v2 and revert on the mug (approved by Ryan 2026-12-14, PASSED)

Test artwork v2 = the v1 wrap master with a vertical "V2 TEST" mark between the two panels (dev database and local storage only; derivative made in a scratch folder, no brand asset touched). Approved and locked in Studio; 16 mockups rendered (black, navy).

| Check | Result |
|---|---|
| Update to v2 (11:25 local) | Job S1–S8 done, attempt 1; S3 appended 8 new mockups (images 11–18); prices, SKUs, variants, tags, title and the 2 original images unchanged; `studio` marker and fulfillment `areas.wrap.sha256` = v2 master (`11197a40fba1`); Customizer template linked to v2, enabled, 0 designs |
| Revert to v1 (11:27 local) | Prepared payload hash identical to the original v1 apply (`5ffe23c7…`); job done; S3 appended 0, skipped 8 (v1 mockups were already there); marker, fulfillment sha (`3cbb4a1da5e1`) and template back to v1; previous version = v2 |
| Webhooks during apply | Studio's own writes were recorded as deferred (no false Conflict) |
| Known by design | Studio never removes images: the mug now has 18 images; the 8 v2 images (positions 11–18) stay until removed by hand in Shopify admin |
| UI fix | History showed webhook notes as "Started"; they now show "Noted" |

## Stage 6: storefront, clean-up, restore, new version (PASSED, 2026-12-14)

| Check | Result |
|---|---|
| Typetees theme pushed as an unpublished draft ("Typetees (Studio test, do not publish)"); Customizer app block added below the variant picker | Done on the draft theme only; live theme untouched |
| Customizer on the mug page (theme editor preview): artwork v1, mood + name fields, counter, Preview modal | Pass. Fonts load through the app proxy once the dev tunnel is live (an expired tunnel made `/apps/typetees/fonts/*` fail and the text fell back to a serif font) |
| Remove the 8 v2 mockups left on the mug after the revert | `productDeleteMedia` on the 8 `[tt:…]` images only; webhook raised a `media` conflict; Accept Shopify changes; 10 images, status applied |
| Restore on a throwaway DRAFT product (separate test artwork, since one application manages one product per artwork + base) | Adopt added tag `customizable`, 8 mockups and 3 app metafields; Restore put title, handle, status, tags, vendor, type, options, variants, SKUs, prices and metafields back exactly; the 8 Studio images stay (by design); application detached; test product deleted, test artwork archived |
| New version from the artwork page (upload a PNG master of the same pixel size → draft vN+1, same base and profile) | Route tests cover draft guard, size, format, unchanged file, unknown area and the created version; form visible on the mug artwork |
