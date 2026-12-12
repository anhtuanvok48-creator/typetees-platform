# Tropical After Hours Hawaiian Shirt: design spec

Collection: **Tropical After Hours**. Status: **PROVISIONAL** (see Open points). Generated from `scripts/product-launch/catalog.ts` and `art.ts`; rebuild with `npm run artwork:build` then `npm run artwork:specs` in `apps/typetees-customizer`.

## Concept brief

The resort shirt after the sun goes down: split leaves, hibiscus and palms under a crescent moon, with a small OPEN LATE tag hidden in the repeat. A chest badge reads TROPICAL AFTER HOURS and carries the owner's initials.

**Audience.** Adults 22-45 buying for vacations, bachelor and bachelorette trips, summer parties and as a personalized gift.

**Look.** Near-black night ground with cobalt leaves and palms, electric lime hibiscus and white moons and sparkles. A seamless 240 mm repeat sized so motifs read at arm's length; no grid feel.

**What is on the product**

- Seamless pattern tile (240 mm, delivered as a 4252 px tile and applied to all five panels)
- Chest badge on the wearer's left chest with TROPICAL / AFTER HOURS and an initials slot in Pacifico, lime

Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.

## Supplier product

| Field | Value | Label |
|---|---|---|
| Product | [All-Over Print Hawaiian Shirt (No chest pocket) \| Polyester](https://www.printdoors.com/products/2254) | VERIFIED |
| PrintDoors id / code | 2254 / NE2IVD | VERIFIED |
| Print method | Thermal transfer (sublimation), all-over print | VERIFIED |
| Ships from | China | VERIFIED |
| US shipping | Standard shipping, $9.38 to $11.29, 10-20 business days | VERIFIED (calculator API, 2026-12-12) |

| Shopify option (Size) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |
|---|---|---|---|---|
| XS | 90 / 6 | THT96J | $10.77 | 215 g |
| S | 20 / 6 | JUJZ4W | $10.77 | 225 g |
| M | 21 / 6 | LTDCKH | $10.77 | 235 g |
| L | 22 / 6 | 97E2WP | $10.77 | 245 g |
| XL | 23 / 6 | 6CR2TK | $10.77 | 255 g |
| 2XL | 24 / 6 | 733RKV | $10.77 | 265 g |
| 3XL | 25 / 6 | AQTDYV | $10.77 | 275 g |
| 4XL | 91 / 6 | 4VIL65 | $10.77 | 285 g |
| 5XL | 92 / 6 | MWL596 | $10.77 | 295 g |

## Artwork spec

| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |
|---|---|---|---|---|---|---|
| Front (`front`) | 1 | 720 x 866.8 | 28.35 x 34.13 | [production/front.png](production/front.png) | 4252 x 5119 | 150 |
| Back (`back`) | 2 | 720 x 862.1 | 28.35 x 33.94 | [production/back.png](production/back.png) | 4252 x 5091 | 150 |
| Left sleeve (`sleeve-left`) | 3 | 720 x 352.5 | 28.35 x 13.88 | [production/sleeve-left.png](production/sleeve-left.png) | 4252 x 2082 | 150 |
| Right sleeve (`sleeve-right`) | 4 | 720 x 353.8 | 28.35 x 13.93 | [production/sleeve-right.png](production/sleeve-right.png) | 4252 x 2089 | 150 |
| Collar (`collar`) | 5 | 720 x 151.8 | 28.35 x 5.97 | [production/collar.png](production/collar.png) | 4252 x 896 | 150 |

- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).
- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.
- `production/pattern-tile-4252.png` is the seamless repeat at PrintDoors' suggested 4252 x 4252 px, for use in the PrintDoors designer if per-panel files are not accepted.

## Personalization zones

Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.

| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |
|---|---|---|---|---|---|---|
| Your initials (`initials`) | Front | text | Required, up to 3 characters, printed in capitals, letters, digits, spaces and . , ' ! ? & # + - | Pacifico, #C8F169 | 452, 199, 68 x 40 | 40-90 pt, shrinks to fit |

Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.

Previews with sample values: [preview-1.png](preview-1.png). Blank stage image for the customizer: [mockup-blank.png](mockup-blank.png).

## Production file requirements

Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.

Files sent to PrintDoors for an order:

- View 1 (Front): order print file from the render job (personalized)
- View 2 (Back): `production/back.png` (static master)
- View 3 (Left sleeve): `production/sleeve-left.png` (static master)
- View 4 (Right sleeve): `production/sleeve-right.png` (static master)
- View 5 (Collar): `production/collar.png` (static master)

## Open points

- Panel sizes are derived from PrintDoors' design canvas (720 mm canvas width, print-area aspect). Confirm panel dimensions and the chest position in the PrintDoors designer before ordering.
- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).
- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.
