# Typetees Studio pilot: Hawaiian Shirt

Goal: show that **three different artworks reuse one Product Base and one mockup pack**, each with its own customization configuration, and each prepared as its own Shopify DRAFT listing on the **dev store** (`typetees-development`). Nothing on production.

Labels: **VERIFIED** = read from PrintDoors' public product data or calculator on 2026-12-12 (see `docs/product-launch/PRINTDOORS_PRODUCT_RESEARCH.md`). **UNVERIFIED** = inferred, provisional, or unknown. No supplier value below is invented; unknowns are left as UNVERIFIED with what would confirm them.

## 1. Product Base: `hawaiian-shirt-pd2254` v1

| Field | Value | Status |
|---|---|---|
| Category | `hawaiian_shirt` | — |
| Supplier | PrintDoors | VERIFIED |
| Supplier product | 2254 / code NE2IVD, "All-Over Print Hawaiian Shirt (No chest pocket) \| Polyester" | VERIFIED |
| Print method | Thermal transfer (sublimation), all-over | VERIFIED |
| Ships from | China | VERIFIED |
| US shipping | Standard $9.38–$11.29, 10–20 business days | VERIFIED (calculator API) |
| Artwork requirements | JPG/PNG, ≥150 dpi, sRGB | VERIFIED (PrintDoors print guide) |
| Fabric weight, exact composition beyond "polyester" | — | UNVERIFIED |
| Garment measurement chart per size | — | UNVERIFIED (not captured yet; needed for listing copy) |
| Colour shift of sublimation on this fabric | — | UNVERIFIED (needs a physical sample) |

### Variants (option "Size", colour id 6)

| Size | size_id | Variant code | Cost 1–9 pcs | Weight | Status |
|---|---|---|---|---|---|
| XS | 90 | THT96J | $10.77 | 215 g | VERIFIED |
| S | 20 | JUJZ4W | $10.77 | 225 g | VERIFIED |
| M | 21 | LTDCKH | $10.77 | 235 g | VERIFIED |
| L | 22 | 97E2WP | $10.77 | 245 g | VERIFIED |
| XL | 23 | 6CR2TK | $10.77 | 255 g | VERIFIED |
| 2XL | 24 | 733RKV | $10.77 | 265 g | VERIFIED |
| 3XL | 25 | AQTDYV | $10.77 | 275 g | VERIFIED |
| 4XL | 91 | 4VIL65 | $10.77 | 285 g | VERIFIED |
| 5XL | 92 | MWL596 | $10.77 | 295 g | VERIFIED |

Source of truth for import: `apps/typetees-customizer/scripts/product-launch/catalog.ts`.

### Print areas (production template)

| Key | Label | PD view | Size (mm) | DPI | Pixels | Status |
|---|---|---|---|---|---|---|
| front | Front | 1 | 720 × 866.8 | 150 | 4252 × 5119 | Size **UNVERIFIED** (derived from PD canvas width 720 mm and print-area aspect) |
| back | Back | 2 | 720 × 862.1 | 150 | 4252 × 5091 | **UNVERIFIED** |
| sleeve-left | Left sleeve | 3 | 720 × 352.5 | 150 | 4252 × 2082 | **UNVERIFIED** |
| sleeve-right | Right sleeve | 4 | 720 × 353.8 | 150 | 4252 × 2089 | **UNVERIFIED** |
| collar | Collar | 5 | 720 × 151.8 | 150 | 4252 × 896 | **UNVERIFIED** |

Also UNVERIFIED: bleed, safe area, seam allowance, whether the front is one panel or split at the placket, panel orientation/mirroring for sleeves and collar, per-size scaling of panels (one file for all sizes vs. graded), chest badge position (`CHEST = {cx 0.675, cy 0.255}` in `art.ts` is PROVISIONAL). Official templates: NOT AVAILABLE off-platform (PrintDoors print guide); the in-browser designer needs a PrintDoors account, which is BLOCKED.

**Rule for the pilot:** Studio shows these warnings on the base, and the review screen of every Hawaiian listing lists them. Listings can be pushed as DRAFT for review, but the production manifest carries `warnings` until the sizes are verified and the base is versioned to v2.

## 2. Mockup pack: `hawaiian-core-pack` v1 (6 views)

| # | View key | Kind | Content | Layers (masks) | Warp | Gallery | Stage |
|---|---|---|---|---|---|---|---|
| 1 | flat-front | flat_lay | Shirt laid flat, front up | front-left, front-right, sleeve-left, sleeve-right, collar | mesh | yes | **yes** (stage for `front`; badge region box) |
| 2 | flat-back | back | Flat, back up | back, sleeve-left, sleeve-right, collar | mesh | yes | — |
| 3 | hanger-angled | angled | On a hanger, 3/4 angle | front-left, front-right, sleeve (near), collar | mesh + displacement | yes | — |
| 4 | detail-badge | detail | Close-up of chest badge and collar | front-right (crop), collar | homography/mesh | yes | — |
| 5 | model-front | model | Model wearing the shirt, front | front-left, front-right, both sleeves, collar; arms/hands in overlay | mesh + displacement + shading | yes | — |
| 6 | model-back | model | Model, back or 3/4 back | back, sleeves, collar; hair/neck in overlay | mesh + displacement + shading | yes | — |

This meets the requirement of at least four mockup views (6) and at least two model photography views (2).

### Assets required (per view)

Base photo of a **blank white/light shirt** (no pocket, camp collar, matching 2254's cut), region masks, shading map, displacement map (views 3, 5, 6), overlay layer (views 5, 6), mesh control points set in Studio, calibration render.

### Asset sourcing (decision needed from Ryan)

| Option | Pros | Cons / unknowns |
|---|---|---|
| A. Licensed stock mockup pack (layered PSD of a blank camp-collar shirt incl. model shots) | Fast, cheap (typically tens of dollars, UNVERIFIED for a specific pack) | Licence must allow commercial use **and** automated rendering of unlimited products; garment cut may differ from 2254 |
| B. Photo shoot of a blank 2254 sample | Exact garment | Needs a PrintDoors account to order a blank/sample (BLOCKED) + photographer + model release |
| C. 3D garment renders (CLO3D/Blender) | Unlimited angles later | Most effort; skill/tooling cost |
| D. PrintDoors' own product photos | Exact garment | Licence for reuse UNVERIFIED; may not be blank |

Recommendation: **A** for the pilot, with the licence text stored in `MockupTemplate.license`; revisit B after the PrintDoors account is unblocked. No AI-generated imagery for the printed surface.

## 3. Three test artworks

All three are original, drawn in code like `scripts/product-launch/art.ts` (no stock or AI imagery), sized to the five print areas above, and tagged as **test listings** on the dev store.

| # | Artwork key | Type | Description | Customization config (independent) |
|---|---|---|---|---|
| 1 | `tropical-after-hours` | panel_set (existing masters in `docs/product-launch/design/2-hawaiian/production/`) | Night tropical repeat with chest badge | Zone `initials`: front, text, required, max 3, uppercase, Pacifico, #C8F169, 40–90 pt, box from `HAWAIIAN_INITIALS` (provisional) |
| 2 | `lime-grove` (new, test) | pattern_tile → masters built per area by Studio | Electric lime leaves on cobalt, larger repeat | Zone `name`: back, text, optional (default ""), max 10, uppercase, Bebas Neue (one of the bundled `FONT_FAMILIES`), white, above the yoke; exact box UNVERIFIED until the back panel size is confirmed |
| 3 | `palm-static` (new, test) | panel_set | Monochrome palm silhouettes | **No zones** (non-personalized listing; Customizer block not enabled) — proves a config of "none" is valid |

Optional variant of artwork 3 for a fuller demo: one `choice` zone (slogan from a list) + one `text` zone, which exercises both zone kinds and the 2-zone limit.

## 4. Pilot workflow (step by step)

1. **Import base**: Studio "Import from launch catalog" creates `hawaiian-shirt-pd2254` v1 (draft) with 9 variants, 5 print areas and their UNVERIFIED labels. Admin reviews, sets `active`.
2. **Create mockup pack**: upload 6 base photos and their masks/maps; for each view drag the mesh in the view editor until the calibration artwork lines up; save; mark pack `active`.
3. **Upload artwork 1**: 5 PNG masters. `studio_validate_artwork` checks each file: decodes, sRGB, size equals area pixels at 150 dpi (±1 px) or aspect within 0.5% (then resampled to exact pixels with a warning), effective DPI ≥ 150, no alpha needed for all-over (alpha → flattened warning). Status `valid`.
4. **Upload artwork 2**: one tile; placement editor sets tile size (mm) and offset; `studio_build_masters` renders 5 masters; validation as above.
5. **Upload artwork 3**: 5 masters, validated.
6. **Customization**: artwork 1 zone editor (drag box on the front master preview, pick font/colour/limits); artwork 2 zone on back; artwork 3 none. Each saved as `CustomizationConfig` v1, independently.
7. **Generate mockups**: one click renders 6 views × 3 artworks = 18 jobs (`studio_render_mockup`). Personalizable artworks render gallery images with a visible sample (e.g. "JLR").
8. **Review**: per artwork, a page showing gallery, stage, masters, zones, warnings (UNVERIFIED sizes), price (suggested $49 from the launch plan, awaiting Ryan's approval), and the exact Shopify payload diff.
9. **Push as DRAFT** to the dev store: one product per artwork, handles `tt-hawaiian-<artwork-key>`, 9 variants each with SKU `TT-HAW-<ARTKEY>-<SIZE>`, 6 gallery images, `$app:fulfillment`, `$app:studio` marker, compiled `$app:customizer`.
10. **Approve** in Studio (records approver + payload hash). Product stays DRAFT on the dev store; activation is not part of the pilot.
11. **Customer test on dev store** (preview of the draft via theme preview or a test channel): personalize artwork 1 and 2, add to cart, place a Bogus Gateway test order (tag `typetees-dev-test`), check the print PNG/PDF and the production manifest (5 views, 1 personalized + 4 masters for artwork 1).
12. **Edit-after-order test**: change artwork 1's zone colour (CustomizationConfig v2), republish, regenerate the earlier order's files → identical sha256 to before (snapshot honoured).

## 5. Acceptance criteria

- One `ProductBase` row and one `MockupTemplate` row referenced by all three artworks (query check).
- 18 generated mockups, all `done`, each linked to its artwork and view; re-running without changes renders 0 new images (`inputHash`).
- 3 DRAFT products on the dev store, none ACTIVE, each with 9 variants mapped to the 9 supplier variant codes.
- Three distinct customization configs: artwork 1 (front initials), artwork 2 (back name), artwork 3 (none).
- Test order produces a complete production manifest; the manifest lists UNVERIFIED warnings.
- Existing launch drafts and the earlier test orders/designs on the dev store are untouched.
- `npm run check` green with the new tests.

## 6. Pilot risks

| Risk | Mitigation |
|---|---|
| Panel sizes wrong → misprinted shirts | Pilot is dev-only; no real orders until the PrintDoors account confirms sizes; base v2 after confirmation |
| Mockup assets don't match 2254's cut | Accept for pilot; note in listing review; replace with option B later |
| Mesh setup takes long per view | Calibration artwork + saved meshes reused by every artwork (that is the point of the pack) |
| Pattern continuity across seams looks off in mockups | Acceptable for mockups; production panels are exact per area |
| Worker memory on 18 renders | One view per job, `sharp.concurrency(1)`, measured in Milestone 1 |
