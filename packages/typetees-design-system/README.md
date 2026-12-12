# Typetees Design System — "Typetees Signature"

Shared brand foundations for every Typetees surface: the Shopify theme, the Product Customizer block and the admin app. One source of tokens, one component stylesheet, generated into each surface by `npm run ds:sync`.

Open `showcase/index.html` (serve the package folder, e.g. `python3 -m http.server --directory packages/typetees-design-system`) for the Typography & Color Showcase: palette with contrast ratios, type scale, Vietnamese glyphs, and every component below.

## Brand

| Color | Hex | Token | Share | Use |
|---|---|---|---|---|
| Cobalt | `#2457E6` | `--tt-color-cobalt` | ~12% | primary buttons, hero panels, links, focus |
| White | `#FFFFFF` | `--tt-color-white` | ~65% | page background, cards |
| Near Black | `#111318` | `--tt-color-ink` | ~20% | text, borders, pop shadows, dark sections |
| Electric Lime | `#C8F169` | `--tt-color-lime` | ~3% | highlights, badges, selected states. Always with ink text, never as text on white |

Supporting tokens: `cobalt-hover #1C46C2`, `cobalt-press #16389C`, `cobalt-soft #EAF0FD`, `cobalt-line #BFD0F8`, `ink-soft #4A4E59`, `ink-faint #6B707C`, `line #E3E5EA`, `line-strong #C9CCD3`, `surface #F5F6F8`, `lime-soft`, `lime-ink`, and status pairs `error`/`success`/`warning`/`info` with `-soft` backgrounds. No orange anywhere.

Contrast (WCAG): ink on white 18.6, white on cobalt 5.9, ink on lime 14.4, ink-soft on white 8.3, ink-faint on white 5.0. Cobalt-line on cobalt is only 3.8, so it is decoration only, never text.

Other token groups: `--tt-text-{xs..4xl}` (fluid `clamp`), `--tt-tracking-*`, `--tt-space-{0..24}`, `--tt-radius-{sm,md,lg,xl,pill}`, `--tt-shadow-{sm,md,lg,pop,pop-sm}` (pop = hard `4px 4px 0` ink offset, the signature hover), `--tt-container-*`, `--tt-motion-*`, `--tt-focus-ring`, `--tt-z-*`. Breakpoints in `brand.json` are reference only (CSS custom properties can't be used in media queries): 375 / 768 / 1024 / 1440.

## Typography

| Role | Font | Weight | Token |
|---|---|---|---|
| UI (body, forms, buttons, admin) | Be Vietnam Pro | 400–800 | `--tt-font-ui`, `--tt-font-weight-ui` |
| Display (short headlines, wordmark) | BM Daniel Bold, falling back to Be Vietnam Pro | 700 only | `--tt-font-display`, `--tt-font-weight-display` |

Rules for BM Daniel: short headlines only (a few words), always uppercase, never body text, never other weights (browsers would fake bold). Capitals with stacked Vietnamese marks (Ế, Ấ, Ể, Ẫ…) are drawn shorter by the font's own design; they are present and correct, just compact. See `docs/FONT_AUDIT.md`. To switch display back to Be Vietnam Pro, set `roles.display.font` to `be-vietnam-pro` (weight 800) and run `npm run ds:sync`.

## Components (`css/components.css`)

All classes are prefixed `tt-` and use only tokens.

| Group | Classes |
|---|---|
| Type | `tt-display` (+ `--xl/--lg/--md/--sm`), `tt-eyebrow`, `tt-highlight` |
| Buttons | `tt-btn` (primary cobalt), `--secondary` (ink outline), `--ghost`, `--lime`, `--danger`, `--small`, `--large`, `--block`; `disabled` and `aria-busy="true"` states; `tt-icon-btn` |
| Forms | `tt-field`, `tt-label`, `tt-help`, `tt-field-error`, `tt-input`, `tt-select`, `tt-textarea`, `tt-range`, `tt-check`, `tt-segmented`, `tt-chip` |
| Status | `tt-badge` (`--cobalt/--lime/--ink/--success/--warning/--error/--neutral`), `tt-dot`, `tt-notice` (`--info/--success/--warning/--error`), `tt-toast` |
| Layout | `tt-card` (`--pop/--cobalt/--soft/--interactive`), `tt-stat`, `tt-tabs`, `tt-count`, `tt-table` / `tt-table-wrap`, `tt-empty`, `tt-modal` |
| Loading | `tt-spinner`, `tt-skeleton`, `tt-progress` |
| Utility | `tt-sr-only` |

Every animation is disabled under `prefers-reduced-motion`. Focus uses `--tt-focus-ring` (3px cobalt, inverse ring on dark).

## Layout

```
tokens/typography.json          fonts, roles, weights, line heights
tokens/brand.json               colors, sizes, spacing, radius, shadows, motion, focus
fonts/                          WOFF2 (Be Vietnam Pro subsets + OFL.txt, BM Daniel)
css/tokens.css                  generated plain CSS (all --tt-* vars + @font-face)
css/components.css              hand-written component styles (source)
(apps/typetees-customizer/storefront/customizer/customizer.css: hand-written customizer layout source)
showcase/                       Typography & Color Showcase (index.html, showcase.css)
scripts/sync.mjs                generator
```

## Where it lands (generated, never edit by hand)

| Surface | Files | Scope |
|---|---|---|
| Shopify theme | `assets/tt-*.woff2`, `snippets/tt-tokens.liquid` (rendered by `css-variables`) | `:root`; theme color settings default to the brand palette |
| Product Customizer block | `snippets/tt-tokens.liquid`, `assets/customizer.css` (= components + customizer layout) | `.tt-host` only, so the host theme is untouched. No font files: Shopify rejects `.woff2` in theme app extension assets, so the block uses the fonts the Typetees theme already loads and falls back to the system stack on other themes |
| Admin app | `public/fonts/…`, `app/styles/typetees-tokens.css`, `app/styles/typetees-components.css` | `:root`. Polaris web components draw in their own shadow DOM and keep Shopify's admin look; our markup (headers, stats, tables, badges) uses the tokens. `app/styles/typetees-admin.css` is hand-written admin layout |

`ds:sync` also removes retired outputs (`tt-typography.liquid`, `typography.css`, `typetees-typography.css`); `ds:check` fails if any output is stale or a retired file is back.

## Commands (repo root)

```bash
npm run ds:sync    # regenerate every output after changing tokens, fonts or component CSS
npm run ds:check   # fail if any output is stale (runs first in npm run check)
```

## Licenses

BM Daniel: © 2019 Rice and Kia Tasbihgou, all rights reserved; no license file supplied. Used on Ryan's decision (see `docs/FONT_AUDIT.md`).

Be Vietnam Pro: SIL Open Font License 1.1, Copyright 2021 The Be Vietnam Pro Project Authors. License text in `fonts/be-vietnam-pro/OFL.txt`.
