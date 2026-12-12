# Stay Hydrated Club Tumbler: design spec

Collection: **Stay Hydrated Club**. Status: **READY FOR REVIEW** (see Open points). Generated from `scripts/product-launch/catalog.ts` and `art.ts`; rebuild with `npm run artwork:build` then `npm run artwork:specs` in `apps/typetees-customizer`.

## Concept brief

Stay Hydrated Club gives water a mascot. Drip, a smiling droplet, sits on a cobalt wrap with a refill tracker and a member badge that prints the owner's name.

**Audience.** Gym-goers, students and office workers who carry a tumbler daily; personalized gifts.

**Look.** Cobalt full wrap with white wave bands, a vertical masthead, lime accents and a near-black outline mascot.

**What is on the product**

- Waves and vertical STAY HYDRATED CLUB masthead (fixed)
- Drip mascot and a refill tracker (fixed)
- Member badge with the name in Bebas Neue, white

Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.

## Supplier product

| Field | Value | Label |
|---|---|---|
| Product | [20oz Straight Tumbler with Straw \| 304 Stainless Steel (Made in USA)](https://www.printdoors.com/products/6796) | VERIFIED |
| PrintDoors id / code | 6796 / CFIXS4 | VERIFIED |
| Print method | UV printing (spray UV) | VERIFIED |
| Ships from | United States (Katy, TX) | VERIFIED |
| US shipping | Express Shipping, $5.54 to $11.10, 4-7 business days | VERIFIED (calculator API, 2026-12-12) |

| Shopify option (Title) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |
|---|---|---|---|---|
| Default Title | 39 / 6 | TQASDR | $8.90 | 310 g |

## Artwork spec

| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |
|---|---|---|---|---|---|---|
| Tumbler wrap (`wrap`) | 1 | 231.5 x 209 | 9.11 x 8.23 | [production/wrap.png](production/wrap.png) | 2734 x 2469 | 300 |

- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).
- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.

## Personalization zones

Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.

| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |
|---|---|---|---|---|---|---|
| Your name (`name`) | Tumbler wrap | text | Required, up to 12 characters, printed in capitals, letters, digits, spaces and . , ' ! ? & # + - | Bebas Neue, #FFFFFF | 146, 148, 62 x 16 | 16-44 pt, shrinks to fit |

Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.

Previews with sample values: [preview-1.png](preview-1.png). Blank stage image for the customizer: [mockup-blank.png](mockup-blank.png).

## Production file requirements

Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.

Files sent to PrintDoors for an order:

- View 1 (Tumbler wrap): order print file from the render job (personalized)

## Open points

- Description says 'Single-sided Print' while the print area spans 231.5 mm (about the full circumference): confirm wrap vs. single side with PrintDoors.
- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).
- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.
