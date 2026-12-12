# Typetees Design System

Shared design foundations for every Typetees surface. Today it holds typography; colors, spacing and components can join later the same way.

## Typography

| Role | Font | Default weight | Token |
|---|---|---|---|
| UI (body, forms, buttons, admin) | Be Vietnam Pro | 400 | `--tt-font-ui`, `--tt-font-weight-ui` |
| Display (headings, wordmark) | BM Daniel Bold, falling back to Be Vietnam Pro | 700 | `--tt-font-display`, `--tt-font-weight-display` |

Also: `--tt-font-weight-{regular,medium,semibold,bold,extrabold}` and `--tt-line-height-{tight,snug,normal}`.

BM Daniel ships without a license file; it is used on Ryan's decision (see `docs/FONT_AUDIT.md`). It has only one weight (Bold 700): never ask for display text at other weights, or browsers will fake bold. To switch display back to Be Vietnam Pro, set `roles.display.font` to `be-vietnam-pro` (weight 800) and run `npm run ds:sync`.

## Layout

```
tokens/typography.json   source of truth (fonts, roles, weights, line heights)
fonts/be-vietnam-pro/    WOFF2 files (latin, latin-ext, vietnamese subsets) + OFL.txt
css/typography.css       generated plain CSS (relative font URLs)
scripts/sync.mjs         generator
```

## Where it lands (all generated, never edit by hand)

| Surface | Files | Scope |
|---|---|---|
| Shopify theme | `themes/typetees-theme/assets/tt-be-vietnam-pro-*.woff2`, `snippets/tt-typography.liquid` | `:root`; used by `css-variables` when the theme setting "Use Typetees brand fonts" is on (default) |
| Product Customizer block | `apps/typetees-customizer/extensions/customizer-block/assets/tt-*.woff2`, `snippets/tt-typography.liquid` | `.tt-host` only, so the host theme is untouched |
| Admin app | `apps/typetees-customizer/public/fonts/be-vietnam-pro/*.woff2`, `app/styles/typetees-typography.css` | `:root`, `html, body`. Polaris web components draw inside their own shadow DOM and may keep Shopify's admin font; our own markup uses the tokens |

## Commands (repo root)

```bash
npm run ds:sync    # regenerate every output after changing tokens or fonts
npm run ds:check   # fail if any output is stale (runs first in npm run check)
```

## Licenses

BM Daniel: © 2019 Rice and Kia Tasbihgou, all rights reserved; no license file supplied.

Be Vietnam Pro: SIL Open Font License 1.1, Copyright 2021 The Be Vietnam Pro Project Authors. The license text ships beside the fonts in `fonts/be-vietnam-pro/OFL.txt`.
