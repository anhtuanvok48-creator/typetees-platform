# TYPETEES_PLATFORM – Development Progress

Last updated: 2026-12-11 (Phase 1)

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/typetees-customizer` | Shopify embedded app (React Router 7, Prisma + SQLite for dev, Polaris web components) plus the `customizer-block` theme app extension. |
| `themes/typetees-theme` | Liquid theme (Shopify skeleton-style structure: sections, blocks, snippets). |
| `docs/` | Project docs, including this file. |
| `packages/`, `infrastructure/` | Empty placeholders. |

## How to verify the repo

From the repo root:

```bash
npm run check
```

This runs, in order: Prisma schema validation, app typecheck, app lint, app tests (Vitest), app production build, `shopify theme check` on the theme, and theme check on the app's theme extension. Individual steps are available as `app:*`, `theme:check` and `extension:check` scripts in the root `package.json`.

## Guardrails

- No `shopify app deploy`, no `theme push`/`publish` to a live theme, no migrations against any non-local database.
- Work on branches, small commits, no force-push or history rewrites.
- `apps/typetees-customizer/vite.config.ts` has an uncommitted local change (a trycloudflare tunnel host in `allowedHosts`). It is intentionally left out of commits.

## Readiness check – 2026-12-11

| Capability | Result | Evidence |
| --- | --- | --- |
| Read/modify files | ✅ | Created and edited files in app, root and docs. |
| npm scripts | ✅ | `npm run typecheck`, `lint`, `build` all pass. Node 26.14, npm 11.21. |
| TypeScript | ✅ | `react-router typegen && tsc --noEmit` clean. |
| Lint | ✅ | ESLint clean. |
| Prisma | ✅ | `prisma validate`, `prisma generate`, `prisma migrate status` (local SQLite, up to date). |
| Build | ✅ | `react-router build` succeeds. |
| Theme check | ✅ | `shopify theme check`: 39 files, no offenses. |
| Automated tests | ⚠️ → ✅ | No test runner existed. Added Vitest (`vitest.config.ts`, `npm test`) and webhook route tests. |
| Inspect failures and fix | ✅ | New test exposed a crash in `webhooks.app.scopes_update.tsx` when `payload.current` is missing; fixed with a guard. |
| Git | ✅ | Work on branches, small commits. |
| Progress doc | ✅ | This file. |

Notes:
- npm 11 skips install scripts of newly added packages unless approved (`npm install-scripts approve <pkg>`). It did not affect Vitest or jsdom; keep in mind if a new dependency needs a postinstall step.

## Phase 1 – Customizer foundation (code complete, not yet run against a dev store)

No Phase 1 existed in the repo, so the scope below was proposed on 2026-12-11 and Ryan confirmed it the same day. Work is on branch `feat/phase-1-foundation`, stacked on `chore/readiness-check`.

| # | Step | Status | Where |
| --- | --- | --- | --- |
| 1 | Remove Shopify template demo code and config | ✅ | `app/routes/app._index.tsx`, `shopify.app.toml` |
| 2 | Data model for templates and saved designs | ✅ | `prisma/schema.prisma`, migration `20261211072519_add_customizer_templates_and_designs`, `app/customizer/config.ts`, `app/models/customizer.server.ts` |
| 3 | Admin pages to set up each product's customizer | ✅ | `app/routes/app.templates._index.tsx`, `app/routes/app.templates.$id.tsx` |
| 4 | Product-page customizer block | ✅ | `extensions/customizer-block/` (theme app extension), `themes/typetees-theme/sections/product.liquid` |
| 5 | Designs on cart lines | ✅ | `app/routes/proxy.designs.tsx` (app proxy), block script, `themes/typetees-theme/sections/cart.liquid` |
| + | Privacy (compliance) webhooks | ✅ | `app/routes/webhooks.compliance.tsx` |

### How it fits together

1. The merchant opens **Customizer templates** in the app, picks a product, and sets print areas, fonts, hex colors, max characters and on/off.
2. Saving stores the template in the app DB and writes the same config as JSON to the product's app-owned metafield `$app:customizer` (defined in `shopify.app.toml`, merchant read-only).
3. On the storefront, the **Typetees customizer** app block reads `product.metafields['$app'].customizer` and renders inputs named `properties[...]` inside the product form, with a live preview.
4. On Add to cart, the block script POSTs the design to `/apps/typetees/designs` (app proxy → `/proxy/designs`). The app verifies the proxy signature, validates the design against the template, stores a `Design` and returns its id, which is added as the hidden property `_design_id`. If the proxy is unreachable, the visible properties still go to the cart.
5. The cart page lists line item properties, hiding ones that start with `_`.

### Config changes that take effect on the next `shopify app dev`

- Scopes are now `write_products,write_app_proxy` (the demo metaobject scopes were removed). The dev store will ask to re-approve scopes.
- New `[app_proxy]` (`/apps/typetees` → `/proxy`), new `$app:customizer` product metafield definition, and a compliance webhook subscription.
- Removed the demo `demo_info` metafield, `example` metaobject and product price-change event subscription.
- `shopify app config validate`: valid, no issues.

### Tests (52, all passing in `npm run check`)

- Pure rules: template form parsing, design validation, serialization.
- Data layer and admin/proxy routes against a throwaway SQLite DB built from the real migrations (`app/test/test-db.ts`); the Admin API and auth are mocked.
- Webhooks, including compliance topics.
- Storefront block script in jsdom: preview, required text, save-then-submit, server errors, proxy down, stale design id.
- The block markup and CSS were also checked visually in a browser with a static harness.

### Not yet verified (needs a dev store)

- Running end to end under `shopify app dev`: admin pages inside the Shopify admin, the block in the theme editor, and the app proxy round trip.
- The Liquid path `product.metafields['$app'].customizer` inside the extension. Shopify documents the `$app` prefix for theme app extensions; confirm it renders on the dev store.
- Fonts are shown by name only; the storefront doesn't load web fonts yet.

### Next candidates

- Load the chosen fonts on the storefront.
- Show the saved design on the order in the admin (line item properties already carry it).
- A merchant-side list of saved designs.

## Changelog

- 2026-12-11: Phase 1 built on `feat/phase-1-foundation`: demo code removed, data model, admin pages, theme app extension block, app proxy for designs, compliance webhooks, theme cart properties. Vitest upgraded to 5, jsdom added.
- 2026-12-11: Readiness check. Added Vitest and first tests, fixed scopes_update webhook crash, added root `package.json` with `npm run check`, created this file.
