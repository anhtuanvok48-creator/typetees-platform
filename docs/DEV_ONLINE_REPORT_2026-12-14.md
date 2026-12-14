# Typetees dev store online: report (2026-12-14)

Scope: DEVELOPMENT only (store typetees-development.myshopify.com, dev app "typetees-customizer").
Production (5nam01, prod app, prod Railway services, prod DB, prod R2) was not touched.

## 1. Final architecture
- One Shopify app (dev app, client f1531c…) with two modules: Studio (admin, /app/studio) and Customer Customizer (theme app block + app proxy).
- Railway project "typetees", environment **development**:
  - `web-dev`: React Router app + background worker in the same process (WORKER_ENABLED=true). The trial plan refused a separate worker service.
  - `Postgres`: dev database with its own volume. It has nothing in common with the production Postgres.
- Files: Cloudflare R2 bucket `typetees-development-files`, prefix `dev-app/`. Production uses `typetees-production-files/typetees/` and is untouched.
- The storefront loads only `customizer.js` and `customizer.css`; Studio code lives only on the server and in the admin.

## 2. URLs
- App (dev): https://web-dev-development-1cad9ef6.up.railway.app (health: /healthz)
- Storefront proxy on the dev store: https://typetees-development.myshopify.com/apps/typetees-3/…
- Dev app version released: typetees-customizer-3 (dev app only). The production app is still on its own typetees-customizer-3, active since 12/12, unchanged.

## 3. How to open it
- Admin: Shopify admin of typetees-development → Apps → typetees-customizer → Studio.
- Storefront: https://typetees-development.myshopify.com/products/daily-mood-club-mug (store password as usual).

## 4–7. Verified with `shopify app dev` stopped
- Studio admin is served by Railway (log: GET /app/studio 200). The artwork list, versions and print master all load, and the image comes from R2.
- Customizer: the block renders from the released extension (CDN …/typetees-customizer-3/assets/customizer.js).
- Live realistic preview: typing "RAILWAY" gives a 1000×1000 mockup rendered by Railway.
- Save design stores the design in the dev DB, and it is restored after reload.
- Studio data: all artworks, versions, product base, production/mockup templates and 88 generated mockups are present.

## 8. Performance
| | origin/main | now |
|---|---|---|
| customizer.js | 33.5 KB (11.5 KB gzip) | 45.7 KB (16.0 KB gzip) |
| customizer.css | 32.6 KB (6.1 KB gzip) | 34.8 KB (6.5 KB gzip) |
| Studio code in storefront bundle | none | none |

The bundle growth is the live product-photo stage and the realistic preview, not Studio.

Product page on the dev store: LCP 1.18 s and CLS 0, with 115 requests in total, 7 of them to the app. A mockup info call takes about 0.8 s, and a cached live image about 2 ms.

## 9. Migration
- DB: local PGlite was copied to the dev Postgres. The 3 migrations were applied with `prisma migrate deploy` (dev DB only). All 20 tables match on row count and on an md5 content hash, and IDs are kept.
- Backup: `apps/typetees-customizer/.data/backups/local-dev-db-2026-12-14T12-16-16-104Z.json` (git-ignored). The local DB is unchanged.
- Files: 129 files (292 MB) were uploaded to R2 under `dev-app/`. The sha256 of all 129 StoredFile rows was re-read from R2 and matches. The old pilot prefix `typetees-dev/` was left as is.

## 10. Automated tests
`npm run check`: 30 test files, 292 tests passed. The build and the theme/extension checks also passed.

## 11. Real Shopify tests
OAuth/embedded admin, Studio pages, R2 images, app proxy (signed), live mockup and saved designs were tested. An order was not placed, so print-file generation after checkout was not re-tested online.

## 12. Git
Branch `feat/studio-mockup-engine`, pushed; last commit 94528a8. No PR was opened, and main is not pushed.

## 13. Limitations and changes made on the dev store
- Dev store theme ("Typetees (Studio test, do not publish)"), templates/product.json:
  - The app block was pointing at an old preview extension ID, so it was repointed to the released one.
  - proxy_path was set to /apps/typetees-3, because the other installed app "Typetees Customizer" holds /apps/typetees.
  - Backup of the original: scratchpad product.json.live-backup.
- The repo theme (`themes/typetees-theme/templates/product.json`) still uses the uid form of the block. Shopify drops that form on push, so a future theme push to the dev store will remove the block. Not changed, because that file is protected and other work is in progress there.
- Running `shopify app dev` again will put the dev store back on the laptop until it is stopped (`shopify app dev clean`).
- No separate worker service (trial limit). Dev uses the same $5 Railway trial credit as production.
- "AI artwork generation (Nano Banana)" does not exist in the code base, and there are no credentials for it. Not built.
