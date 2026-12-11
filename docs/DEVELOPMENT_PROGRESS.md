# TYPETEES_PLATFORM – Development Progress

Last updated: 2026-12-11

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/typetees-customizer` | Shopify embedded app (React Router 7, Prisma + SQLite for dev, Polaris web components). Still mostly the Shopify app template. |
| `themes/typetees-theme` | Liquid theme (Shopify skeleton-style structure: sections, blocks, snippets). |
| `docs/` | Project docs, including this file. |
| `packages/`, `infrastructure/` | Empty placeholders. |

## How to verify the repo

From the repo root:

```bash
npm run check
```

This runs, in order: Prisma schema validation, app typecheck, app lint, app unit tests (Vitest), app production build, and `shopify theme check`. Individual steps are available as `app:*` and `theme:check` scripts in the root `package.json`.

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
| Git | ✅ | Work on branch `chore/readiness-check`, small commits. |
| Progress doc | ✅ | This file. |

Notes:
- npm 11 now skips install scripts of newly added packages unless approved (`npm install-scripts approve <pkg>`). It did not affect Vitest; keep in mind if a new dependency needs a postinstall step.

## Phase 1

No Phase 1, roadmap or milestone is defined anywhere in the repo (searched all docs, READMEs, AGENTS.md/CLAUDE.md files). A proposal is below, pending Ryan's confirmation. Nothing beyond the readiness work has been built yet.

### Proposed Phase 1 – Foundation for the T-shirt customizer

1. **Remove template demo scaffolding** from the app: the "generate product" demo on `app._index`, the `demo_info` product metafield and `example` metaobject in `shopify.app.toml`, and the unused `app.additional` page.
2. **Data model**: Prisma models for customization templates (which products are customizable, print areas, allowed fonts/colors) and saved customer designs, with local migrations and tests.
3. **Admin UI**: an app page to list and edit customization templates per product.
4. **Storefront entry point**: a theme app extension block that renders the customizer on the product page, reading template config via an app proxy or metafields.
5. **Cart integration**: attach the design to the cart line as line item properties so orders carry the print details.
6. **Tests and checks** for each step, kept green under `npm run check`.

## Changelog

- 2026-12-11: Readiness check. Added Vitest and first tests, fixed scopes_update webhook crash, added root `package.json` with `npm run check`, created this file.
