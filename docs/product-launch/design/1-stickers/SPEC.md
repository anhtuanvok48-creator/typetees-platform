# Skate Club Sticker Sheet: design spec

Collection: **Skate Club Collection**. Status: **PROVISIONAL** (see Open points). Generated from `scripts/product-launch/catalog.ts` and `art.ts`; rebuild with `npm run artwork:build` then `npm run artwork:specs` in `apps/typetees-customizer`.

## Concept brief

A club you join by sticking it on your board. Six stickers read as one membership kit: the crest, the nameplate, the mascot wheel, a bolt, a slogan card and a to-do ticket.

**Audience.** Teen and young adult skaters, and people who decorate laptops and bottles. Gift buyers who want something small with a name on it.

**Look.** Flat shapes, thick near-black outlines, cobalt and electric lime on white die-cut borders. Hand-set headline type (BM Daniel) with slight rotation so the sheet feels collected, not templated.

**What is on the product**

- Skate Club crest: round badge with arc lettering and a lime deck with wheels (fixed)
- This board belongs to: lime nameplate, the only personalized sticker (nickname in Permanent Marker)
- Lil' Wheel: smiling wheel mascot with speed lines and a sparkle (fixed)
- Send It bolt: lime lightning bolt with slanted lettering (fixed)
- Grip it & rip it: tilted cobalt slogan card with a lime swoosh (fixed)
- Today's plan: ticket with BAIL. / REPEAT. / LAND! checklist (fixed)

Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.

## Supplier product

| Field | Value | Label |
|---|---|---|
| Product | [Waterproof Sticker (Custom Shape) \| Paper](https://www.printdoors.com/products/7066) | VERIFIED |
| PrintDoors id / code | 7066 / 5W6BZI | VERIFIED |
| Print method | Digital printing, cut to shape | VERIFIED |
| Ships from | China | VERIFIED |
| US shipping | Standard shipping, $5.54, 10-20 business days | VERIFIED (calculator API, 2026-12-12) |

| Shopify option (Title) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |
|---|---|---|---|---|
| Default Title | 39 / 6 | DSBXBQ | $1.30 | 60 g |

## Artwork spec

| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |
|---|---|---|---|---|---|---|
| Sticker sheet (`sheet`) | 1 | 290 x 210 | 11.42 x 8.27 | [production/sheet.png](production/sheet.png) | 3425 x 2480 | 300 |

- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).
- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.

## Personalization zones

Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.

| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |
|---|---|---|---|---|---|---|
| Your nickname (`nickname`) | Sticker sheet | text | Required, up to 10 characters, printed in capitals, letters, digits, spaces and . , ' ! ? & # + - | Permanent Marker, #111318 | 119, 49, 52 x 16 | 12-36 pt, shrinks to fit |

Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.

Previews with sample values: [preview-1.png](preview-1.png), [preview-2.png](preview-2.png). Blank stage image for the customizer: [mockup-blank.png](mockup-blank.png).

## Production file requirements

Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.

Files sent to PrintDoors for an order:

- View 1 (Sticker sheet): order print file from the render job (personalized)

## Open points

- PrintDoors' 'Skateboard Sticker' (AX6P73) is skateboard grip tape (9x33 in), not stickers, so the sheet uses Waterproof Sticker (Custom Shape).
- Whether one sheet is cut into six separate stickers (kiss-cut) is not stated on the product page: confirm with PrintDoors before launch.
- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).
- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.
