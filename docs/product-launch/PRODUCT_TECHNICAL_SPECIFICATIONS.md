# Technical specifications: first six products

Source of truth in code: `apps/typetees-customizer/scripts/product-launch/catalog.ts` (supplier mapping, listing, zones) and `art.ts` (artwork). Per-product detail, including the concept brief, is in `design/<n>-<product>/SPEC.md`. Supplier facts and their labels are in [PRINTDOORS_PRODUCT_RESEARCH.md](PRINTDOORS_PRODUCT_RESEARCH.md).

## Print areas and production files

| Product | Area (PrintDoors view) | Print size | Master file | DPI | Personalized |
|---|---|---|---|---|---|
| [Skate Club Sticker Sheet](design/1-stickers/SPEC.md) | Sheet (1) | 290 x 210 mm | 3425 x 2480 px | 300 | Yes |
| [Tropical After Hours Hawaiian Shirt](design/2-hawaiian/SPEC.md) | Front (1) | 720 x 867 mm | 4252 x 5119 px | 150 | Yes |
| | Back (2) | 720 x 862 mm | 4252 x 5091 px | 150 | No |
| | Left sleeve (3) | 720 x 353 mm | 4252 x 2082 px | 150 | No |
| | Right sleeve (4) | 720 x 354 mm | 4252 x 2089 px | 150 | No |
| | Collar (5) | 720 x 152 mm | 4252 x 896 px | 150 | No |
| [Daily Mood Club Mug](design/3-mug/SPEC.md) | Wrap (1) | 225 x 96.4 mm | 4429 x 1897 px | 500 | Yes |
| [Stay Hydrated Club Tumbler](design/4-tumbler/SPEC.md) | Wrap (1) | 231.5 x 209 mm | 2734 x 2469 px | 300 | Yes |
| [Pixel Playground Phone Case](design/5-phone/SPEC.md) | Back (1) | 74.9 x 155 mm | 1475 x 3051 px | 500 | Yes |
| [Tiny Sidekick AirPods Case](design/6-airpods/SPEC.md) | Front (1) | 35 x 35.4 mm | 689 x 697 px | 500 | Yes |

Rules that hold for every file:

- PNG, sRGB, DPI written into the file; at least PrintDoors' 150 dpi minimum (VERIFIED requirement).
- Aspect ratio follows PrintDoors' recommended pixels or print-area overlay for each product. Mug and tumbler masters match the recommended aspect exactly (4429 x 1897, 2681 x 2421 scaled to 300 dpi).
- Hawaiian panel heights are derived from the print-area overlay aspect at PrintDoors' 720 mm canvas width (UNVERIFIED until checked in the PrintDoors designer). A seamless 4252 px pattern tile is included as a fallback.
- The phone artwork keeps the top-left 45 x 45 mm free for the camera because PrintDoors publishes no cut-out template for this case (NOT FOUND).

## Personalization zones (customizer configuration)

Each product's customizer template is in "locked" mode: `text.enabled = false`, `images.enabled = false`, artwork per area set in `artworkUrl`, at most two `zones`. The validator rejects templates that mix zones with free text or uploads.

| Product | Zone | Type | Limits | Font, color | Size range |
|---|---|---|---|---|---|
| Stickers | Your nickname | text, required | 10 chars, caps | Permanent Marker, #111318 | 12-36 pt |
| Hawaiian | Your initials | text, required | 3 chars, caps | Pacifico, #C8F169 | 40-90 pt |
| Mug | Today's mood | choice, optional | 6 slogans, default POWERED BY COFFEE | Bebas Neue, #2457E6 | 14-34 pt |
| Mug | Your name | text, required | 12 chars, caps | Bebas Neue, #111318 | 12-30 pt |
| Tumbler | Your name | text, required | 12 chars, caps | Bebas Neue, #FFFFFF | 16-44 pt |
| Phone | Name or initials | text, required | 10 chars, caps | Bebas Neue, #FFFFFF | 10-24 pt |
| AirPods | Your initials | text, required | 4 chars, caps | Bebas Neue, #FFFFFF | 7-18 pt |

Allowed characters: letters A-Z, digits, space and `. , ' ! ? & # + -`. Emoji and other scripts are rejected with a message. Text shrinks to fit its box using the font's real glyph widths; values that would print below the minimum size are rejected at add-to-cart.

## How it works in the customizer

1. The storefront block reads the product's `$app:customizer` metafield. In locked mode it shows the product preview with the artwork, plus one input (or select) per zone; area tabs list only areas that hold a zone. Drag, free text, image upload and layer tools are hidden.
2. On add to cart the server rebuilds the printed layers from the field values only (client layers are ignored), validates them, and saves the design. The cart line gets the design id and a summary such as `Your name: “MAYA”`.
3. After the order, the render job downloads the locked artwork from the Shopify CDN at full resolution (CDN hosts only, size and pixel limits), draws the customer's text on top and writes one print PNG per personalized area plus a PDF and a mockup. Areas without a zone are not rendered: the master file is used as is.

Tested on 2026-12-12: `npm run check` passes (design tokens, Prisma, typecheck, lint, all unit tests including 10 new zone tests, app build, theme check, extension check). A render with the dev-store configuration produced print files at the master sizes (mug 4429 x 1897, Hawaiian front 4252 x 5119, AirPods 689 x 697) from artwork served by the Shopify CDN, and an injected free-text layer was ignored.

## Shopify product mapping (dev store)

| Shopify product (handle) | Option | Variants and SKUs | Price | PrintDoors mapping |
|---|---|---|---|---|
| skate-club-sticker-sheet | none | TT-STICKERS | $12.00 | 7066, size 39 / color 6, DSBXBQ |
| tropical-after-hours-hawaiian-shirt | Size | TT-HAWAIIAN-XS … TT-HAWAIIAN-5XL (9) | $49.00 | 2254, size ids 90, 20, 21, 22, 23, 24, 25, 91, 92 / color 6 |
| daily-mood-club-mug | Color | TT-MUG-BLACK, TT-MUG-NAVY | $26.00 | 2891, size 39 / color 5 (JSI85I), 103 Dark Blue (OBKU2B) |
| stay-hydrated-club-tumbler | none | TT-TUMBLER | $34.00 | 6796, size 39 / color 6, TQASDR |
| pixel-playground-phone-case | Model | TT-PHONE-IPHONE17, -IPHONEAIR, -IPHONE17PRO, -IPHONE17PROMAX | $29.00 | 4239, size ids 1029-1032 / color 5 |
| tiny-sidekick-airpods-case | none | TT-AIRPODS | $19.00 | 147, size 39 / color 6, HDWXGG |

Each product also carries an `$app:fulfillment` JSON metafield with the PrintDoors product id, per-SKU size/color/variant codes, unit cost, shipping method and the master file per print view (with its SHA-256), so whoever fulfils an order has the mapping on the product itself. Variant unit cost is set to the PrintDoors list price (on the VND dev store Shopify rounds it to whole units).

## Fulfillment (manual until the PrintDoors API is unlocked)

PrintDoors' Open API supports exactly what is needed (upload a print file per order, create the product, create the order for platform Shopify, pay), but the `app_key`/`app_secret` are issued only by PrintDoors (BLOCKED). Until then, per order:

1. In the Typetees app admin, open the order's design and download the print PNG for each personalized area (the render job writes them after Shopify sends the order).
2. In PrintDoors, create the product from the matching PrintDoors id (see `$app:fulfillment`), upload the personalized PNG to its view, and the master PNG from `design/<n>-<product>/production/` to any other view (Hawaiian back, sleeves, collar).
3. Create a manual order with the customer's address, choose the shipping method from the table above, and pay from the PrintDoors balance.
4. Add the tracking number to the Shopify order when PrintDoors ships.

An automated integration was not built because it cannot be tested without credentials.
