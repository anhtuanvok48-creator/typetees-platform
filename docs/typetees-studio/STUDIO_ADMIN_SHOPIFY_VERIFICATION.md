# Studio Admin: verification in the real Shopify admin

Date: 2026-12-13. Store: `typetees-development.myshopify.com` (dev store only).
App config: `shopify.app.toml` (dev app). Database: local dev Postgres (PGlite, 127.0.0.1:5433).
Storage: local disk (no S3/R2 variables in the dev `.env`). Nothing was pushed or deployed.
No Shopify metafields were written, and Apply Artwork was not started.

## Result

Every Studio flow works in the embedded admin after two dev-only fixes (below).

| # | Check | Result |
|---|-------|--------|
| 1 | `shopify app dev` starts, tunnel up, worker started | Pass |
| 2 | `/app/studio` opens in the admin; "Studio" shows in the app nav | Pass |
| 3 | Import ceramic mug | **Failed first (400 Bad Request), fixed**, then Pass |
| 3 | Import again (duplicate prevention) | Pass: "already imported. Nothing changed."; DB counts unchanged |
| 4 | Product Base, Artwork, Mockup Template listings | Pass |
| 5 | Draft version: render form hidden, "Approve and lock this version first" | Pass |
| 5 | Approve and lock | Pass; the DB trigger refuses a later edit of the version |
| 5 | Render validation ("Pick at least one colour.") | Pass |
| 5 | Render 3 colours x 4 views = 24 mockups | Pass, about 15 s for all 24 |
| 5 | Render the same again | Pass: "24 mockups: 24 already rendered (reused)." No new jobs |
| 6 | Gallery auto-refresh (Queued, then images, no page reload) | Pass |
| 6 | Retry failed (2 rows set to failed in the dev DB) | Pass: "2 failed mockups queued again.", both done, same files reused |
| 7 | Browser console, server log | No app errors after the fixes (see notes) |
| 8 | Home, Products, Designs, design detail, Print queue, storefront proxy | Pass; no existing rows changed |

## Issues found

### 1. Every admin form action failed in dev with 400 "Bad Request" (fixed)

React Router 7.18 compares the browser's `Origin` header with `request.url` before
running an action. Under `shopify app dev` the Cloudflare tunnel ends TLS, so the dev
server sees `http://<tunnel>` while the admin iframe sends `Origin: https://<tunnel>`.
The check fails for every action, not only Studio (the Print queue retry, design
"Regenerate print files", and so on all failed the same way in dev). Production is not
affected: `server/app.mjs` trusts the forwarded protocol, so the origins match.

Fix: new `apps/typetees-customizer/react-router.config.ts` that sets
`allowedActionOrigins` to the app's own host from `SHOPIFY_APP_URL`. No other site is
allowed. Confirmed: the same request now passes the check, and every action above worked.

### 2. Vite dev error on every page: "No loader is configured for .node files" (fixed)

Vite's dependency scan reached the native `@resvg/resvg-js` binary through the
server-only imports and failed to pre-bundle it, logging the error on each request.
Fix: `optimizeDeps.exclude: ["@resvg/resvg-js"]` in `vite.config.ts`. The error is gone
from the log since the restart. The browser never loads this module.

`vite.config.ts` also holds Ryan's own uncommitted `allowedHosts` change, so this
one-line addition is left uncommitted with it.

### 3. Minor, not fixed

- The render form's messages ("Pick at least one colour.", "24 mockups: …") show at the
  top of the page, out of view of the Render button. Fine for now; a candidate for M6.
- `scripts/dev-tunnel.sh` prints "Binary file … matches" when it reads the tunnel URL
  (needs `grep -a`). The tunnel works.
- The browser tools only see the admin's top frame, so console messages from inside the
  app iframe could not be read. The only console error is from Shopify's own admin
  (CSP report-only notice). Server logs were read in full instead.

## Data changes in the dev database

Before: 9 designs, 23 files, 8 customizer templates, 27 jobs, no Studio rows.
After: the same designs, templates and existing files, plus

- 1 product base, 1 profile, 1 artwork with 1 approved and locked version, 1 mockup template;
- 24 generated mockups (all done), 53 Studio files (28 template assets, 1 artwork master,
  24 renders), 5 `render_mockup` jobs (4 views plus 1 retry).

To test Retry, two finished mockups were set to `failed` directly in the dev DB. Retry
re-rendered them and reused the same files (identical checksums), so no orphan files.

## Screenshots

`studio-admin-verify/`: 0 the 400 error before the fix, 1 import, 2 import again,
3 approved and locked, 4 queued, 5 gallery done, 6 retry.
