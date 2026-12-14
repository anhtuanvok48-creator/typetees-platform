# Studio artworks: design spec, upload and command line

Each product base has a **design spec**: Studio → the base (or **New artwork**) → Design spec.
Download the spec (.md) and the layout guide (.png) and give both to the designer or to an
AI image model (Nano Banana: the aspect ratio the spec names, e.g. 21:9 for the mug wrap, at 4K).
Upload the result on the same page (**New artwork**) or on an artwork page (**New version**).
Uploads may be PNG, JPG or WebP within 1% of the print area's proportions and at least 300 dpi;
Studio scales them to the exact master size (mug wrap 4429×1897 px, 500 dpi).

The same works from the command line, for an AI agent or a developer. Run from `apps/typetees-customizer/`.

```bash
npm run studio:artwork -- list
npm run studio:artwork -- new --title "Cat Mom Mug" --master ./cat-mom.png
npm run studio:artwork -- version --artwork cat-mom-mug --master ./cat-mom-v2.png --notes "Brighter colours"
npm run studio:artwork -- spec --profile mood-name --out ./specs
```

## What it does

| Command | Result |
|---|---|
| `list` | Every artwork with its versions, status, base and mockup count. |
| `new` | A new artwork with a DRAFT v1 on the latest active, locked product base (default `mug-11oz-two-tone`). |
| `version` | The next DRAFT version of an artwork: same base and personalization, new print master. |
| `spec` | Writes the base's design spec (.md) and layout guide (.png); `--profile` adds the personalization boxes. |

Options for `new`: `--base <key>`, `--key <slug>` (default from the title),
`--profile <key>` (personalization; off by default, because a profile's zones
sit at fixed places on the artwork), `--type panel_set|placed_graphic|pattern_tile`,
`--notes`, `--approve` (approve and lock right away). `version` takes `--notes`
and `--approve`. `--master` is a path, or `<area>=<path>` (repeatable) for bases
with several print areas.

## Rules it enforces

- The master is stored as a PNG at the print area's exact pixel size (mug wrap: 4429×1897 px,
  225×96.37 mm at 500 dpi). Smaller or larger uploads at the same proportions (±1%, at least 300 dpi) are scaled.
- An artwork key is unique; a new version is refused while a draft exists or when the file is unchanged.
- Dev only: it refuses unless the shop in `.shopify/project.json` is
  `typetees-development.myshopify.com` and `DATABASE_URL` is a local database.
- It never calls Shopify and prints no secrets.

## After the script

1. Studio → the artwork: **Approve and lock** (unless `--approve` was used).
2. **Render mockups** for the colours to sell.
3. Studio applications → **Apply an artwork**: a new DRAFT product, or **Prepare update to vN**
   on the existing application, then confirm. Revert goes back to the previous version.

Steps 1–2 change only the local Studio data; step 3 writes to the dev store and needs approval.
POD artwork follows the product brief, not the brand palette (CLAUDE.md §4).
