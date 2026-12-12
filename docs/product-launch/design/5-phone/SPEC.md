# Pixel Playground Phone Case: design spec

Collection: **Pixel Playground**. Status: **PROVISIONAL** (see Open points). Generated from `scripts/product-launch/catalog.ts` and `art.ts`; rebuild with `npm run artwork:build` then `npm run artwork:specs` in `apps/typetees-customizer`.

## Concept brief

An 8-bit level on the back of your phone: clouds, coins, a heart and a game pad around a pixel PLAY title, with a PLAYER 1 plate that carries the owner's name.

**Audience.** Gamers and fans of retro pixel art, teens and young adults; personalized gifts.

**Look.** Cobalt background, lime and white pixel sprites built on a strict pixel grid, near-black plate. The top-left 45 x 45 mm stays clear for the camera.

**What is on the product**

- Pixel scene: cloud, coins, heart, game pad, PLAY title, PIXEL PLAYGROUND, PRESS START (fixed)
- PLAYER 1 plate with the name in Bebas Neue, white

Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.

## Supplier product

| Field | Value | Label |
|---|---|---|
| Product | [iPhone 17 Series Silicone Cases \| Silicone](https://www.printdoors.com/products/4239) | VERIFIED |
| PrintDoors id / code | 4239 / AYTZRN | VERIFIED |
| Print method | UV printing (spray UV) | VERIFIED |
| Ships from | China | VERIFIED |
| US shipping | Standard shipping, $5.61 to $5.84, 10-20 business days | VERIFIED (calculator API, 2026-12-12) |

| Shopify option (Model) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |
|---|---|---|---|---|
| iPhone 17 | 1029 / 5 | 4G3A78 | $3.00 | 63 g |
| iPhone Air | 1030 / 5 | USVXQD | $3.00 | 62 g |
| iPhone 17 Pro | 1031 / 5 | MG3O8L | $3.00 | 64 g |
| iPhone 17 Pro Max | 1032 / 5 | UZA6V6 | $3.00 | 72 g |

## Artwork spec

| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |
|---|---|---|---|---|---|---|
| Case back (`back`) | 1 | 74.9 x 155 | 2.95 x 6.10 | [production/back.png](production/back.png) | 1475 x 3051 | 500 |

- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).
- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.

## Personalization zones

Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.

| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |
|---|---|---|---|---|---|---|
| Name or initials (`name`) | Case back | text | Required, up to 10 characters, printed in capitals, letters, digits, spaces and . , ' ! ? & # + - | Bebas Neue, #FFFFFF | 14, 124, 47 x 9.5 | 10-24 pt, shrinks to fit |

Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.

Previews with sample values: [preview-1.png](preview-1.png). Blank stage image for the customizer: [mockup-blank.png](mockup-blank.png).

## Production file requirements

Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.

Files sent to PrintDoors for an order:

- View 1 (Case back): order print file from the render job (personalized)

## Open points

- The case is black silicone; whether PrintDoors prints a white underbase for the cobalt artwork is not stated.
- No public print template (camera cut-out position, safe zone) for this case. Artwork keeps the top-left 45 x 45 mm free and is built at the iPhone 17 aspect; other models differ by under 1%.
- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).
- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.
