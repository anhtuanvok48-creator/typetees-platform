# Tiny Sidekick AirPods Case: design spec

Collection: **Tiny Sidekick**. Status: **PROVISIONAL** (see Open points). Generated from `scripts/product-launch/catalog.ts` and `art.ts`; rebuild with `npm run artwork:build` then `npm run artwork:specs` in `apps/typetees-customizer`.

## Concept brief

Bloop, a tiny lime cloud with a smile, is the sidekick that rides along with your AirPods. Initials sit under the TINY SIDEKICK line.

**Audience.** AirPods 1st/2nd generation owners, gift buyers looking for a small personalized add-on.

**Look.** A cobalt rounded tile with a lime cloud, white sparkles and a white type line, simple enough to stay crisp at 35 mm.

**What is on the product**

- Bloop cloud with sparkles and TINY SIDEKICK (fixed)
- Initials line in Bebas Neue, white

Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.

## Supplier product

| Field | Value | Label |
|---|---|---|
| Product | [AirPods 1or2 wireless headphone cover \| Plastic](https://www.printdoors.com/products/147) | VERIFIED |
| PrintDoors id / code | 147 / Q8DEW7 | VERIFIED |
| Print method | UV printing (spray UV) | VERIFIED |
| Ships from | China | VERIFIED |
| US shipping | Standard shipping, $5.29, 10-20 business days | VERIFIED (calculator API, 2026-12-12) |

| Shopify option (Title) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |
|---|---|---|---|---|
| Default Title | 39 / 6 | HDWXGG | $1.80 | 50 g |

## Artwork spec

| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |
|---|---|---|---|---|---|---|
| Case front (`front`) | 1 | 35 x 35.4 | 1.38 x 1.39 | [production/front.png](production/front.png) | 689 x 697 | 500 |

- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).
- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.

## Personalization zones

Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.

| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |
|---|---|---|---|---|---|---|
| Your initials (`initials`) | Case front | text | Required, up to 4 characters, printed in capitals, letters, digits, spaces and . , ' ! ? & # + - | Bebas Neue, #FFFFFF | 8, 25.4, 19 x 6.6 | 7-18 pt, shrinks to fit |

Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.

Previews with sample values: [preview-1.png](preview-1.png). Blank stage image for the customizer: [mockup-blank.png](mockup-blank.png).

## Production file requirements

Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.

Files sent to PrintDoors for an order:

- View 1 (Case front): order print file from the render job (personalized)

## Open points

- PrintDoors lists only an AirPods 1st/2nd generation cover. No AirPods 3, 4 or Pro option was found, which limits the market.
- Clear case: whether colors get a white underbase is not stated.
- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).
- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.
