# Daily Mood Club Mug: design spec

Collection: **Daily Mood Club**. Status: **READY FOR REVIEW** (see Open points). Generated from `scripts/product-launch/catalog.ts` and `art.ts`; rebuild with `npm run artwork:build` then `npm run artwork:specs` in `apps/typetees-customizer`.

## Concept brief

A membership card for your morning. One side has the Daily Mood Club masthead and a MEH / OK / ICONIC mood meter; the other side is a cobalt card where the customer picks today's mood and adds their name.

**Audience.** Office and work-from-home coffee drinkers, gift buyers for coworkers, teachers and friends.

**Look.** White wrap with cobalt display type (BM Daniel), lime sparkles and a cobalt card with a dashed stitch line. Reads well on both the Black and Navy two-tone mugs.

**What is on the product**

- Left panel: DAILY / MOOD / CLUB masthead with sparkles and a mood meter (fixed)
- Right panel: TODAY'S MOOD slot (choice of six slogans) and MEMBER name plate

Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.

## Supplier product

| Field | Value | Label |
|---|---|---|
| Product | [11oz Personalized Two-Tone Mug \| Ceramic (Made in USA)](https://www.printdoors.com/products/2891) | VERIFIED |
| PrintDoors id / code | 2891 / 8UBMSB | VERIFIED |
| Print method | Thermal transfer (sublimation), full wrap | VERIFIED |
| Ships from | United States (Fremont, CA) | VERIFIED |
| US shipping | Express Shipping, $5.54 to $9.49, 4-7 business days | VERIFIED (calculator API, 2026-12-12) |

| Shopify option (Color) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |
|---|---|---|---|---|
| Black | 39 / 5 | JSI85I | $7.60 | 330 g |
| Navy | 39 / 103 | OBKU2B | $7.60 | 330 g |

## Artwork spec

| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |
|---|---|---|---|---|---|---|
| Mug wrap (`wrap`) | 1 | 225 x 96.4 | 8.86 x 3.79 | [production/wrap.png](production/wrap.png) | 4429 x 1897 | 500 |

- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).
- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.

## Personalization zones

Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.

| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |
|---|---|---|---|---|---|---|
| Today's mood (`mood`) | Mug wrap | choice | One of: “Main character energy”, “Powered by coffee”, “Not a morning person”, “Currently thriving”, “Do not disturb”, “One more episode”. Optional, default “Powered by coffee” | Bebas Neue, #2457E6 | 131, 40.5, 78 x 13 | 14-34 pt, shrinks to fit |
| Your name (`name`) | Mug wrap | text | Required, up to 12 characters, printed in capitals, letters, digits, spaces and . , ' ! ? & # + - | Bebas Neue, #111318 | 140, 68, 60 x 12 | 12-30 pt, shrinks to fit |

Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.

Previews with sample values: [preview-1.png](preview-1.png), [preview-2.png](preview-2.png). Blank stage image for the customizer: [mockup-blank.png](mockup-blank.png).

## Production file requirements

Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.

Files sent to PrintDoors for an order:

- View 1 (Mug wrap): order print file from the render job (personalized)

## Open points

- Handle position relative to the wrap is shown on the supplier template but not dimensioned: check the first proof in the PrintDoors designer.
- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).
- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.
