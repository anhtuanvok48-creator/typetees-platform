# Milestone 6: execution report

Applying Studio artwork to Shopify. Started 2026-12-14. Design: [MILESTONE_6_TECHNICAL_DESIGN.md](MILESTONE_6_TECHNICAL_DESIGN.md) (revision 5). Spike evidence: [PHASE_6_1_SPIKE_REPORT.md](PHASE_6_1_SPIKE_REPORT.md).

Status values: NOT_STARTED, IN_PROGRESS, BLOCKED, IMPLEMENTED, TESTED, AWAITING_APPROVAL, COMPLETED. "Tested" here means tested locally with mocked Shopify unless a line says "dev store".

| Phase | Status | Notes |
|---|---|---|
| 0 Baseline audit | COMPLETED | §0 |
| 1 Design revision 5 | COMPLETED | Design §12 |
| 2 Data model | COMPLETED | Tested on isolated DBs; applied to the **local** dev DB after a backup (§2) |
| 3 Shopify service layer | TESTED | Locally, against an in-memory Shopify fake. Reads also run on the dev store (Phase 8). No dev-store write yet |
| 4 Apply pipeline | TESTED | Locally (fake). **AWAITING_APPROVAL** for the first real dev-store write (§11) |
| 5 Studio UI | TESTED | Route tests + rendered in the dev admin (§5) |
| 6 Webhooks | AWAITING_APPROVAL | Routes implemented and tested; the `shopify.app.toml` subscription is prepared, not applied (§6) |
| 7 Update / revert / restore / discard | TESTED | Locally (fake) |
| 8 Mug readiness (read only) | COMPLETED | Dev store, reads only (§8) |
| 9 Testing | COMPLETED | `npm run check` exit 0; 28 files, 277 tests (§9) |
| 10 Documentation | COMPLETED | This report + design rev. 5 |

**Where things stand:** implemented and tested locally; the migration is applied to the local dev DB; nothing has been written to any Shopify store; nothing is committed, pushed or deployed. Real Shopify writes stay off until Ryan approves the plan in §11 **and** `STUDIO_SHOPIFY_WRITE_SHOPS` is set in the dev `.env` (currently unset, so the guard refuses every write; the UI says so).

---

## 0. Baseline audit (2026-12-14)

**Repository**
- Branch `feat/studio-mockup-engine`, HEAD `6a3aa76405fb` ("docs: add Typetees brand identity instructions", by Ryan, on top of `a7b3257`). That commit also contains the design revision 4, the 6.1 spike report, the spike scripts and the dev `vite.config.ts` change.
- Working tree at start: ` M CLAUDE.md` (Ryan's uncommitted change, not touched). Nothing untracked except ignored files.
- Not pushed beyond what was pushed on 2026-12-13 (`a7b3257`); `6a3aa76` is local.

**Baseline checks** (`npm run check` at the repo root): initially **failed** on my own Phase 6.1 spike scripts, which Ryan had committed in `6a3aa76`:
- `tsc`: `Buffer` passed to `Blob` in `spike-6.1/write.ts`. Fixed by wrapping it in `Uint8Array`.
- ESLint: 73 × `no-explicit-any` in the three spike scripts. Fixed with a file-level disable comment, because they are throwaway, loosely typed read-back scripts.

After those two script-only fixes: **exit 0**. That covers:
- design-system check, Prisma validate, typecheck, lint;
- **25 test files, 214 tests passed**;
- build, theme check, extension check.

**Architecture (verified in code)**

| Area | Finding | Reuse in M6 |
|---|---|---|
| Prisma | Postgres everywhere. 2 migrations: `postgres_baseline` and `studio_foundation` (with `down.sql`, lock triggers, the `typetees.studio_purge` flag, an immutable `TemplateSnapshot`, and a `Design_guard_ordered` trigger). | New additive migration with `down.sql`, following the same trigger pattern. |
| Studio models | `Artwork`, `ArtworkVersion` (immutable once locked), `ProductBase` (+ variants, production templates), `MockupTemplate` (+ views, assets), `CustomizationProfile`, `GeneratedMockup` (dedupe by `inputHash`), `TemplateSnapshot`. | Unchanged. |
| `applyArtworkVersionToTemplate` | Compiles a locked approved version into `CustomizerTemplate.config` + `artworkVersionId` + `studioVariantMap`. | Called by step S5. |
| Customizer contract | `CustomizerTemplate` 1:1 with product (`@@unique([shop, productId])`); `$app:customizer` metafield via `syncTemplateMetafield`; `customizable` tag via `syncCustomizableTag`. | Reused as is. |
| Order integrity | `Design.templateSnapshotId` + `orderManifest` + `frozenAt`; DB trigger blocks edits to ordered designs; snapshot rows immutable. | Untouched. Template updates don't reach frozen designs (regression test). |
| Job queue | `Job` table, `enqueue(type, shop, payload, {dedupeKey})`, atomic claim, backoff, a 10-minute lock timeout, and a handler map in `worker.server.ts`. | New job type `apply_artwork`. |
| Admin API from jobs | `unauthenticated.admin(shop)` (offline token, refreshed by the library). | Same, wrapped in one guarded client. |
| Storage | `StoredFile` + `storage()` (local disk or S3/R2); `storeStudioFile`, `readFileBytes`; `mockupWriteTarget` refuses non-dev buckets. | Backups stored as `StoredFile` kinds `studio_shopify_backup` and `studio_shopify_backup_image` through the same guarded path. |
| Studio UI | `app.studio._index`, `app.studio.artworks.$id`, `requireStudio()` (`STUDIO_ENABLED`), brand components `BrandHeader`/`StudioBadge`, `tt-*` CSS. | New pages follow the same pattern. |
| Webhooks | `authenticate.webhook`; orders/refunds/app routes exist; product webhooks do not. | New route files; the TOML subscription needs approval. |
| Tests | Vitest with a throwaway PGlite per file (all migrations applied), a harness that mocks `shopify.server` + `db.server`, and a migration up/down test. | Same harness. |

**Dev environment (read only)**
- `DATABASE_URL` → `postgresql://127.0.0.1:5433/postgres`, the local PGlite server (`npm run db:dev`, data in `.data/dev-postgres`). It is not Railway.
- Rows: 8 templates, 9 designs (dev test orders), 76 stored files, 53 jobs, Studio rows from M5 (1 base, 1 artwork v1 approved and locked, 1 mockup template, 24 mockups). Migrations: baseline and studio_foundation.
- `STUDIO_ENABLED=true`; S3 unset (local storage); `STUDIO_SHOPIFY_WRITE_SHOPS` unset.
- Shopify dev store `typetees-development.myshopify.com`. Scopes: `read/write_products`, `read/write_orders`, `read/write_app_proxy`. Admin API `2026-07`.

**Implementation dependencies (in order)**
1. Migration + models: `ProductApplication`, `ApplicationEvent`, plus a new `StoredFile` kind. Needed by everything.
2. The guarded Shopify client (allow-list), then the product service (read, fingerprint, SKU lookup, order check, writes). Needed by the pipeline and webhooks.
3. The application service (validate, prepare, payload, adoption check, backup). Needed by the job and UI.
4. The `apply_artwork` job (S1–S8). Needed by the UI apply/update/revert flows.
5. Webhook routes, then update, revert, restore, discard, then the UI.

---

## 2. Data model (Phase 2)

**Migration** `prisma/migrations/20261214150000_studio_product_application/` (`migration.sql` + `down.sql`). Additive only: two new tables, indexes, foreign keys, check constraints, two trigger functions. No change to existing tables or rows. Test `app/test/migration-m6.test.ts` checks "additive only" and runs up → down → up on an isolated PGlite.

| Table | Purpose | Key rules (DB-enforced) |
|---|---|---|
| `ProductApplication` | One artwork × product base applied to one Shopify product, over time (versions current / previous / prepared) | `mode` ∈ created, adopted. `status` ∈ draft, prepared, applying, applied, failed, conflict, deleted, detached, discarded. `@@unique(shop, activeKey)` (one live application per artwork + base) and `@@unique(shop, activeProductId)` (one live application per product); terminal statuses must clear both keys. FKs to Artwork / ArtworkVersion / MockupTemplate / StoredFile are `RESTRICT`; template `SET NULL`. A row can't be deleted except by the shop purge (`typetees.studio_purge`). |
| `ApplicationEvent` | Append-only audit log | UPDATE and DELETE are rejected by trigger (purge excepted). `dedupeKey` unique (idempotent steps and webhook ids). `result` ∈ ok, failed, skipped, conflict, info. Secrets are redacted before insert. |

`StoredFile` gains two kinds (code only, column is free text): `studio_shopify_backup` (JSON) and `studio_shopify_backup_image`. `deleteStudioDataForShop` (shop/redact) now deletes events, then applications, first.

**Applying to the dev DB (4.5 checklist)**
- Target verified: `DATABASE_URL` host `127.0.0.1`, port `5433`, db `postgres`, served by the local `pglite-server --db=.data/dev-postgres`. Not Railway, not production (no production URL exists on this machine).
- Affected: only the two new tables. Existing rows untouched.
- Backup: `.data/backups/dev-before-m6-application-20261214.json` (logical export of every table, sha256 `030e4945…289c`).
- Applied with `prisma migrate deploy` (2026-12-14 09:50). A second export compared table by table: every existing table identical (jobs 54 = 54); the two new tables empty.
- Rollback: `npx prisma db execute --file prisma/migrations/20261214150000_studio_product_application/down.sql --schema prisma/schema.prisma` (drops only what this migration added and its `_prisma_migrations` row; tested). Reversible as long as the new tables hold nothing worth keeping.
- Note on DB rule 4: this is the shared dev DB that holds the dev test orders. I applied it because the M6 brief asks for migrations to be applied under the 4.5 checklist and the dev app needs the tables; the change is additive and the data was verified identical afterwards. Say so if you want it rolled back.

## 3. Shopify service layer (Phase 3)

All in `app/studio/shopify/`:
- `guard.server.ts`: `assertStudioWriteAllowed(shop)`. Allowed only when **all** hold: `STUDIO_ENABLED=true`; shop in the **code** constant `STUDIO_DEV_WRITE_SHOPS = ["typetees-development.myshopify.com"]`; shop in env `STUDIO_SHOPIFY_WRITE_SHOPS`; shop not a known production shop (`5nam01-r0.myshopify.com`, refused first, even if listed).
- `admin.server.ts`: the one GraphQL client. Every `mutation` runs the guard before the request; THROTTLED is retried; errors are typed (`ShopifyApiError`).
- `product.server.ts`: the **only** module with product/media/metafield/tag/deletion mutations (test T-GUARD-2 scans the app). Reads: full product with paginated variants, media and metafields; `productFingerprint`; handle lookup; exact-SKU lookup; `orderHistoryCheck` (§3.10 / §12.1, rule `order-history/v1-createdAt`). Writes, each guarded again: `productSetWithoutFiles` (refuses a `files` key and non-DRAFT creation), `appendMedia` (staged upload + `productUpdate(media:)`, append only), `metafieldsSet/Delete` (`$app`), `tagsAdd`, `deleteProduct`, and `setCreatedProductFiles` (A1: created products only, separate typed confirmation, ownership = `mediaMap` id **and** `[tt:sha12]` alt tag, non-Studio images backed up first, re-read if the gallery changed, post-write `lost` check; not exposed in the UI, I8). No `productCreateMedia`; `productSet(files:)` is never sent for adopted products.

## 4. Apply pipeline (Phase 4)

`app/models/studio-applications.server.ts` (model) and `studio-apply-job.server.ts` (job).
- **Prepare** (no Shopify write): validates (approved+locked version, active base/profile, verified supplier codes, every view × colour mockup rendered for the chosen sample, template compiles, price/handle/SKU rules; for adoption the §3.7 Step A check and the order check), builds a deterministic payload and its sha256.
- **Confirm** posts the hash; the server refuses a different hash. Adoption: the backup (JSON + every original image's bytes, sha256-verified by reading back) is written before the job is queued, once, never overwritten.
- **Job `apply_artwork`** (`dedupeKey apply:<applicationId>`, 4 attempts, existing queue): S1 re-validate → S2 drift (fingerprint vs last write / backup) + SKU re-check → S4 `productSet` without files (adopted: no call at all when nothing on the product changes) → S3 append only the mockups whose `[tt:]` tag is missing → S5 template via `applyArtworkVersionToTemplate` (one transaction) → S6 one `metafieldsSet` (customizer, studio marker, fulfillment merged keeping unknown keys) → S7 tag → S8 read back and verify, store fingerprint + snapshot.
- Write-ahead events per step keyed by run id; a retry skips finished steps and re-reads Shopify for a step that started without finishing (lost `productSet` response → found again by handle + marker; lost append → no duplicate media). Logic errors stop without retry; network errors retry with backoff and end as `failed` after the last attempt.
- Execution order note: S4 runs before S3 because the creating `productSet` carries no files (I7). Step names are kept from the design.

## 5. Studio UI (Phase 5)

Brand standard **v2.1** read in full (README + Markdown) before this phase. Used: §4 color tokens (only via the existing `tt-*` design-system classes: Cobalt hero, Lime eyebrow/secondary CTA, Near Black text, White surfaces), §5 font roles (Be Vietnam Pro UI through the existing classes, display face only in the existing hero title), §9 UI rules (labels, helper/error text, focus states, typed confirmations, state not by color alone: every badge has a text label). No logo/mascot asset used; no new colors, fonts or assets; nothing in `themes/brand-identity/` touched. Only a few layout rules added to `typetees-admin.css`.

Pages (behind `STUDIO_ENABLED`, linked from the app nav and the Studio overview):
- `/app/studio/applications`: list with mode (Created/Adopted) and status badges (Prepared, Applying, Applied, Failed, Conflict, Deleted, Detached, Discarded), and the write-guard notice.
- `/app/studio/applications/new`: version, target (create DRAFT / adopt DRAFT with the resource picker), colours (unverified supplier codes disabled), mockup template, views, sample; **Prepare** writes nothing to Shopify.
- `/app/studio/applications/:id`: preview (variants with SKU kept/new and prices, gallery in final order, storefront summary, payload hash), confirm button naming the action (typed ADOPT for adoption), live S1–S8, retry, prepare update to latest / revert to previous, conflict resolution (accept / typed OVERWRITE), restore preview with will / will not / not backed up lists and typed RESTORE, Re-upload original image, typed DETACH, Discard draft (typed handle), full history.
- Customizer editor protection (§5.2): Studio-managed templates are badged in the list; the editor shows a banner and disabled buttons; the **server** refuses save and delete with 403; "Add product" refuses a product with a live application.

Checked in the dev admin (embedded, `typetees-development`): list and new pages render with the brand header and the guard notice. Desktop width only; mobile/tablet not checked in the admin frame.

## 6. Webhooks (Phase 6)

Routes `webhooks.products.update.tsx` and `webhooks.products.delete.tsx`. They never write to Shopify.
- update: no application → ignored; duplicate webhook id → skipped before any change; `detached`/`discarded` → `ignored_detached`, `deleted` → `ignored_deleted` (no re-read, never reactivated); `applying` → recorded only; `updated_at` not newer than Studio's last write → `own_write`; otherwise re-read through the Admin API, compare fingerprints, and only on a difference set `conflict` with the changed field names.
- delete: marks `deleted`, frees the active keys; repeats are no-ops.

**Prepared, not applied** (needs approval, then `shopify app deploy --config shopify.app.toml` for the **dev** app only; no new scope):
```toml
  [[webhooks.subscriptions]]
  uri = "/webhooks/products/update"
  topics = [ "products/update" ]

  [[webhooks.subscriptions]]
  uri = "/webhooks/products/delete"
  topics = [ "products/delete" ]
```
Until then the routes exist but receive nothing; drift is still caught by S2 before every write.

## 7. Update, revert, restore, discard (Phase 7)

`app/models/studio-application-ops.server.ts`:
- **Update / revert**: prepare with the latest approved / previous version, then the normal confirm and job. Same idempotency.
- **Conflict**: accept (only if the three `$app` metafields are intact), or overwrite (typed; records the current fingerprint so the next confirmed apply may write).
- **Detach**: DB only; releases the template for the Customizer editor; no Shopify write.
- **Discard draft**: only Studio-created, DRAFT, marker names this application, order check `none` (not `unknown`), no non-Studio images, no saved designs, typed handle. Deletes the product, then the template row.
- **Data restore** (adopted): backup JSON sha256 checked against the `adopt_backup` event and every image's sha256 before anything; drift check; one `productSet` with no files (restorable fields only; complete variant list by id; variants added later kept); `metafieldsSet/Delete`; re-read and compare; only then remove the marker, restore the template row and detach. A mismatch fails as `data_restore_incomplete` and keeps the marker. Images are never removed.
- **Re-upload original image**: verified bytes appended again (new media id), once.

## 8. Daily Mood Club Mug readiness (Phase 8, read only)

Run: `npm run studio:mug-readiness` (2026-12-14 09:53 local). Dev store only; the script's client throws on any mutation and it calls only the read-only validation (no DB write). Reads used: product (paginated), SKU lookup, shop/scopes, product order search, full order scan, `ordersCount`.

| Check | Result |
|---|---|
| Product `gid://shopify/Product/15626739679604` | "Daily Mood Club Mug", handle `daily-mood-club-mug`, **DRAFT** |
| Options / variants | `Color` = Black, Navy. Black `TT-MUG-BLACK` ↔ base `black` (JSI85I); Navy `TT-MUG-NAVY` ↔ `navy` (OBKU2B). Exact one-to-one; supplier codes agree with `$app:fulfillment`. White not selected (base code `PILOT-WHITE` is unverified) |
| SKUs | Present, unique in the store |
| Prices | `26` on both; **kept as is**, no conversion |
| Images | 2, both READY; kept; 8 Studio mockups (4 views × 2 colours) would be appended after them |
| Metafields | `$app:customizer`, `$app:fulfillment` (unknown keys such as `shipping` would be kept); no other namespace; no Studio marker |
| Customizer template | Exists, 0 designs, not linked to an artwork version |
| Print file | `$app:fulfillment.areas.wrap.sha256` = the Studio master's sha256 (`3cbb4a1d…1819`): same file |
| Order history | **`none`** via Path 2: store created 2026-12-11T04:18:07Z (younger than 59 days), full scan 12 orders, oldest 2026-12-11T13:55:49Z, `ordersCount` 12 EXACT = scan, product search 0 hits |
| **Only blocker** | The write guard: `STUDIO_SHOPIFY_WRITE_SHOPS` is not set. That is intentional until approval |

So the mug passes every adoption check except the deliberate write switch. Path 2 stays valid only while the store is younger than 59 days (until about 2027-02-08) and no back-dated or imported order appears; the check runs again at prepare and in the job.

## 9. Testing (Phase 9)

`npm run check` at the repo root, 2026-12-14: **exit 0** (design-system check, Prisma validate, typecheck, lint, tests, build, theme check 70 files, extension check 4 files). **28 test files, 277 tests** (baseline 214). New tests:
- `app/models/studio-applications.test.ts` (50): guard (T-GUARD-1..3, source scan), redaction, prepare/confirm/hash, create (T-APPLY-1), idempotent re-apply, update with a merchant image kept, drift → conflict with no write, SKU race (T-SKU-5), recovery after a lost or failed `productSet`, staged upload, append, metafields, tag (T-REC), final failure, adoption with backup and append-only media (T-ADOPT), tampered backup (T-RESTORE-7/8), A4 variants rule (T-SKU-3), order history paths and every `unknown` reason (T-OH), media removal rules (T-MEDIA-6), webhooks (T-WH incl. duplicates and terminal states), accept/overwrite, detach, discard rules, Data restore (incl. complete variant list, later variant kept, incomplete restore keeps the marker), Re-upload.
- `app/routes/__tests__/app.studio.applications.test.ts` (11): pages, server-side refusal for a non-allowed store with no Shopify call, typed detach, webhook routes, editor protection (T-ED).
- `app/test/migration-m6.test.ts` (2) and the updated schema-drift test.

All Shopify behaviour in these tests is the in-memory fake (`app/test/fake-shopify.ts`), modelled on the 6.1 spike results. **Not tested on the dev store yet:** any write path. Regression: the existing Customizer, design, order webhook, snapshot and print tests all pass unchanged.

## 10. Files

New: `app/studio/shopify/{guard,admin,product}.server.ts`, `app/models/studio-applications.server.ts`, `studio-apply-job.server.ts`, `studio-application-ops.server.ts`, routes `app.studio.applications._index/new/$id.tsx`, `webhooks.products.update/delete.tsx`, the migration, `scripts/studio/m6-mug-readiness.ts`, tests and `app/test/fake-shopify.ts`.
Changed: `schema.prisma`, `files.server.ts` (2 file kinds), `jobs.server.ts` (job type), `worker.server.ts` (handler), `studio.server.ts` (purge), `app.templates.$id.tsx` / `_index.tsx` (§5.2 guard), `app.tsx` and `app.studio._index.tsx` (links), `brand.tsx` (status labels), `typetees-admin.css`, `package.json` (`studio:mug-readiness`), test harness, the three spike scripts (lint/type fixes), design doc (rev. 5).
Not changed: `shopify.app.toml` and the production/prodtest TOMLs, scopes, `.env` files, Railway, Cloudflare, R2, `themes/`, `CLAUDE.md`.

**Known limitations**
- Studio writes only to DRAFT products in M6 (an ACTIVE product is refused, not partially updated).
- Conflicts are detected only at the next apply until the webhook subscription is approved.
- Created-product Studio image removal (`setCreatedProductFiles`) exists and is tested but has no UI (I8).
- Adopted variant edits through Studio are not offered; adoption never sends `variants`.
- Data restore of inventory item fields relies on `productSet` accepting them (verified for create in the launch script, not yet for restore on the dev store).

## 11. Approvals needed (execution plan per 4.3)

Nothing below has been done. Each item is a separate approval.

**A. Turn on Studio writes for the dev store.** Add `STUDIO_SHOPIFY_WRITE_SHOPS=typetees-development.myshopify.com` to the local dev `.env` only, then restart `shopify app dev`. No Shopify call by itself. Reversible by removing the line.

**B. First real write: one Studio-created DRAFT test product** (proves the pipeline before touching the mug).
- Shop `typetees-development.myshopify.com`. New product, handle e.g. `studio-m6-test-mug`, DRAFT, Black + Navy, price entered in store currency, generated SKUs `TT-DAILY-MOOD-CLUB-MUG-MUG-11OZ-TWO-TONE-BLACK/-NAVY`.
- Mutations: `productSet` (no files), `stagedUploadsCreate` + `productUpdate(media:)` ×8 images, one `metafieldsSet` (customizer, studio, fulfillment), `tagsAdd customizable`.
- Recovery: "Discard draft" deletes it (only because Studio created it, it's DRAFT and has no orders).
- Verification: S8 read-back (status, variants, SKUs, prices, 8 tagged images, 3 metafields, tag) plus a manual look in admin; then a re-apply to prove "no duplicates", then Discard.
- Expected final state: nothing left on the store after Discard; the application `discarded` with full history.
- Order matters: the test product uses the same artwork + base as the mug, and only one live application per artwork + base is allowed, so it must be discarded before C.

**C. Adopt the Daily Mood Club Mug** (`gid://shopify/Product/15626739679604`), after B.
- Fields affected: append 8 Studio mockups after the 2 existing images; `$app:customizer` (compiled from v1), `$app:studio` marker (new), `$app:fulfillment` (merged: `areas.wrap.sha256` unchanged, `studio` key added, unknown keys kept); tag `customizable` (already used by the Customizer). **Not** changed: title, handle, status, prices (26), variants, SKUs, existing images.
- Backup first (JSON + both images, sha256 verified). Recovery: "Restore product data" puts back the metafields and tags and removes the marker; the 8 Studio images stay and are listed for manual removal in admin (no safe API removal on adopted products, E6).
- Verification: S8 read-back plus fingerprint; the readiness check re-runs at prepare and in the job.

**D. Product webhooks**: add the two subscriptions in §6 to `shopify.app.toml` and deploy the **dev** app config. No new scope.

**E. Git**: commit and push this work (nothing is committed).
