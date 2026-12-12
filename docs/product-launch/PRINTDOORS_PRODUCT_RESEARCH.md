# PrintDoors product research: first six Typetees products

Researched 2026-12-12 from PrintDoors' public site and the public JSON endpoints the site itself uses (no account, no login). Nothing was ordered or paid for.

**Labels.** VERIFIED: read directly from PrintDoors' product data or pages on the date above. UNVERIFIED: stated or implied but not confirmed (needs PrintDoors to confirm). NOT FOUND: looked for and not published. BLOCKED: needs a PrintDoors account or credentials, which were not requested or used.

## How the data was collected

| Source | What it gives | Label |
|---|---|---|
| `https://www.printdoors.com/products/{id}` | Product page (single-page app) | VERIFIED |
| `/req/frontend/basicProducts?keyword=…` | Catalogue search | VERIFIED |
| `/req/frontend/basicProduct/{id}?id={id}&product_id=0` | Price tiers, colors, sizes, size chart, print areas (`print_areas`, `actual_sizes` in mm), recommended pixels, production time (`deliver`), origin, mockups | VERIFIED |
| `/req/frontend/logisticsCal/{id}?color_id=…&size_id=…` | US shipping methods with the computed per-unit charge | VERIFIED (matches the on-page calculator for AirPods $5.29 and Hawaiian XXS) |
| PrintDoors print guide | JPG or PNG, 150 dpi minimum, sRGB. States they no longer provide product templates for designing on your side | VERIFIED |
| Open API docs (doc.printdoors.com) | Upload material, `product/quickCreate`, create order (platform Shopify), pay order, webhooks | VERIFIED (docs read). Use: BLOCKED, `app_key`/`app_secret` are issued only by the PrintDoors team |
| PrintDoors designer, template downloads, account pricing, order placement | Needs a PrintDoors account | BLOCKED |

General findings that apply to all six:

- Single-unit orders: VERIFIED. Every price table starts at 1 piece, and product copy says orders can start from one piece.
- Per-order personalization: VERIFIED as possible through the Open API (each order can upload its own print file). Credentials: BLOCKED.
- Shopify app/integration: PrintDoors lists Shopify as an order platform in the Open API (`platform` 5). Whether their Shopify app can map one product to per-order personalized files without the API: UNVERIFIED.
- Prices are USD list prices for 1-9 pieces. The site also shows a "20% OFF" promotion price on most items (listed below as promo); this report uses the list price for margins.
- Downloadable templates: NOT AVAILABLE (print guide). Print-area sizes come from the product data and the public print-area overlay images.

## 1. Skateboard Stickers: Skate Club Collection

**Category check.** PrintDoors' "Skateboard Sticker | Polyester" ([303](https://www.printdoors.com/products/303), code AX6P73, $4.00) is skateboard grip tape sold in 9x33 in and 10x33 in, not stickers (VERIFIED from its sizes and size chart). The category is kept as stickers, using PrintDoors' die-cut sticker sheet instead. This is a product substitution within the same category, not a category change.

| Field | Value | Label |
|---|---|---|
| Product | [Waterproof Sticker (Custom Shape) \| Paper](https://www.printdoors.com/products/7066) | VERIFIED |
| ID / code | 7066 / 5W6BZI; variant DSBXBQ (One Size, White) | VERIFIED |
| Base cost | $1.30 (1-9), $1.21 (10-49), $1.15 (50+); promo $1.04 | VERIFIED |
| Variants / colors | One Size, White | VERIFIED |
| Material | Waterproof paper sticker, smooth glossy surface, oil and tear resistant | VERIFIED |
| Dimensions | Sheet 11.41 x 8.26 in (29 x 21 cm); print area 290 mm wide; cut tolerance 1-3 mm | VERIFIED |
| Print method | Digital printing, cut to shape | VERIFIED |
| Printable area | One side, full sheet | VERIFIED |
| Recommended file | 2900 x 2100 px | VERIFIED |
| Multiple stickers on one sheet (kiss-cut around 6 shapes) | Product name says custom shape; whether several separate shapes are cut on one sheet is not stated | UNVERIFIED |
| Mockups | 8 product images, 3D preview | VERIFIED |
| Production time | 1-2 days | VERIFIED |
| Origin | China | VERIFIED |
| US shipping (60 g) | Standard $5.54, 10-20 business days; Fast $8.28, 7-12; Express $38.41, 4-7 | VERIFIED |
| Single-unit fulfillment | Yes | VERIFIED |
| Personalization | Per-order file via Open API | VERIFIED (API docs); BLOCKED (credentials) |

Alternative: Holographic Sticker (Custom Shape) [7067](https://www.printdoors.com/products/7067), same price and size.

## 2. Hawaiian Shirt: Tropical After Hours

| Field | Value | Label |
|---|---|---|
| Product | [All-Over Print Hawaiian Shirt (No chest pocket) \| Polyester](https://www.printdoors.com/products/2254) | VERIFIED |
| ID / code | 2254 / NE2IVD | VERIFIED |
| Base cost | $10.77 all sizes (1-9), $10.23 (10-49), $9.69 (50+); promo $8.61 | VERIFIED |
| Sizes | XXS, XS, S, M, L, XL, XXL, 3XL, 4XL, 5XL (Typetees lists XS-5XL) | VERIFIED |
| Size chart (length / half bust, cm) | XXS 73.5/53.5, XS 75.5/56.5, S 77.5/59.5, M 79.5/62.0, L 81.5/64.5, XL 83.5/67.5, XXL 85.5/70.5, 3XL 87.0/72.0, 4XL 88.5/73.5, 5XL 90.0/75.0 (flat, 1-3 cm tolerance) | VERIFIED |
| Color | White base, all-over print | VERIFIED |
| Material | Terylene (polyester), lightweight | VERIFIED |
| Construction | Lapel (camp) collar, short sleeves, button front, no chest pocket, double-layer back shoulder | VERIFIED |
| Print method | Thermal transfer, all-over | VERIFIED |
| Printable areas | 5 views: front, back, left sleeve, right sleeve, collar | VERIFIED |
| Panel dimensions in mm | Canvas `actual_width` 720 mm for every view; panel heights derived from the print-area aspect (front about 720 x 867 mm) | VERIFIED (inputs); derived sizes UNVERIFIED until checked in the designer |
| Recommended file | 4252 x 4252 px; 150 dpi in product data | VERIFIED |
| Care | Hand or machine wash, max 45°C, do not bleach, do not soak | VERIFIED |
| Mockups | 7 images | VERIFIED |
| Production time | 3-5 days | VERIFIED |
| Origin | China | VERIFIED |
| US shipping | Standard: XS (215 g) $9.38, L (245 g) $10.09, 5XL (295 g) $11.29, 10-20 business days. Fast $12.90 (L). Express $44.89 (L) | VERIFIED |
| Single-unit fulfillment | Yes | VERIFIED |
| Personalization | Per-order file via Open API | VERIFIED (docs); BLOCKED (credentials) |

Alternatives considered: [2554](https://www.printdoors.com/products/2554) ($8.50, has a chest pocket, S-3XL, 100 dpi), [3864](https://www.printdoors.com/products/3864) ($7.20, stretch fabric, S-5XL), [2605](https://www.printdoors.com/products/2605) ($7.40, up to 7XL). 2254 was chosen for the widest size run at 150 dpi without a pocket breaking the pattern.

## 3. Ceramic Mug: Daily Mood Club

| Field | Value | Label |
|---|---|---|
| Product | [11oz Personalized Two-Tone Mug \| Ceramic (Made in USA)](https://www.printdoors.com/products/2891) | VERIFIED |
| ID / code | 2891 / 8UBMSB; variants Black JSI85I (color 5), Dark Blue OBKU2B (color 103, listed as Navy on Typetees) | VERIFIED |
| Base cost | $7.60 flat, any quantity; promo $6.08 | VERIFIED |
| Colors | 12 two-tone colors (handle and inside colored, white body): Black, Orange, Red, Pink, Dark Blue, Wathet, Light green, Yellow, Date red, Medium blue, Golden yellow, Dark green | VERIFIED |
| Material | Ceramic, lead-free; microwave and dishwasher safe, hand wash recommended | VERIFIED |
| Dimensions | 11 oz, 8.1 cm diameter x 9.6 cm tall | VERIFIED |
| Print method | Thermal transfer, full-width print | VERIFIED |
| Printable area | One wrap, 225 mm wide | VERIFIED |
| Recommended file | 4429 x 1897 px | VERIFIED |
| Handle position on the wrap | Shown on the overlay, not dimensioned | UNVERIFIED |
| Mockups | 84 images (all colors) | VERIFIED |
| Production time | 1-2 days | VERIFIED |
| Origin | US, Fremont Factory No.1, Fremont CA | VERIFIED |
| US shipping (330 g) | Express Shipping $5.54 (calculator range up to $9.49), average 4-7 business days. "Standard Shipping Label" $0.10 requires contacting an account manager | VERIFIED |
| Single-unit fulfillment | Yes | VERIFIED |
| Personalization | Per-order file via Open API | VERIFIED (docs); BLOCKED (credentials) |

Alternatives: Classic White Mug [867](https://www.printdoors.com/products/867) ($2.61, China, standard shipping about $14.78 for 440 g, so landed cost is higher and delivery slower), 11oz Black Mug [7275](https://www.printdoors.com/products/7275) ($8.60, US).

## 4. Insulated Tumbler: Stay Hydrated Club

| Field | Value | Label |
|---|---|---|
| Product | [20oz Straight Tumbler with Straw \| 304 Stainless Steel (Made in USA)](https://www.printdoors.com/products/6796) | VERIFIED |
| ID / code | 6796 / CFIXS4 | VERIFIED |
| Base cost | $8.90 flat; promo $7.12 | VERIFIED |
| Variants / colors | One Size, White | VERIFIED |
| Material | 304 stainless steel, double-wall vacuum insulated, leak-proof lid, straw | VERIFIED |
| Dimensions | 6.5 cm wide x 20 cm tall | VERIFIED |
| Print method | Spray UV printing | VERIFIED |
| Printable area | 231.5 mm wide, recommended 2681 x 2421 px | VERIFIED |
| Wrap vs one side | Description says "Single-sided Print" while the area spans about the full circumference | UNVERIFIED (conflict, ask PrintDoors) |
| Mockups | 7 images | VERIFIED |
| Production time | 1-2 days | VERIFIED |
| Origin | US, Houston Factory No.1, Katy TX | VERIFIED |
| US shipping (310 g) | Express Shipping $5.54 (calculator range up to $11.10), average 4-7 business days | VERIFIED |
| Single-unit fulfillment | Yes | VERIFIED |
| Personalization | Per-order file via Open API | VERIFIED (docs); BLOCKED (credentials) |

Alternatives: same tumbler from other US factories [3055](https://www.printdoors.com/products/3055) and [6148](https://www.printdoors.com/products/6148) ($8.90); 20oz Insulated Tumbler [6598](https://www.printdoors.com/products/6598) ($9.40, 270 mm area, 500 dpi).

## 5. Phone Case: Pixel Playground

| Field | Value | Label |
|---|---|---|
| Product | [iPhone 17 Series Silicone Cases \| Silicone](https://www.printdoors.com/products/4239) | VERIFIED |
| ID / code | 4239 / AYTZRN; variants iPhone 17 4G3A78, 17 Air USVXQD, 17 Pro MG3O8L, 17 Pro Max UZA6V6 | VERIFIED |
| Base cost | $3.00 (1-9), $2.88 (10-49), $2.73 (50+); promo $2.40 | VERIFIED |
| Color | Black silicone | VERIFIED |
| Dimensions (L x W x D) | 17: 15.3 x 7.7 x 1.1 cm; Air: 15.9 x 7.9 x 0.9; Pro: 15.2 x 7.6 x 1.2; Pro Max: 16.7 x 8.2 x 1.2 | VERIFIED |
| Print method | Spray UV printing | VERIFIED |
| Recommended file | 17: 1437 x 2972 px; Air: 1506 x 3110; Pro: 1457 x 2982; Pro Max: 1575 x 3228 | VERIFIED |
| Print-area template (camera cut-out, safe zone) | Print area data is empty (0 x 0) | NOT FOUND |
| White underbase on black silicone | Not stated | UNVERIFIED |
| Mockups | None in product data | NOT FOUND |
| Production time | 2-4 days | VERIFIED |
| Origin | China | VERIFIED |
| US shipping | Standard $5.61 (17, 63 g) to $5.84 (Pro Max, 72 g), 10-20 business days; Fast $8.35-8.58; Express $38.52-38.83 | VERIFIED |
| Single-unit fulfillment | Yes | VERIFIED |
| Personalization | Per-order file via Open API | VERIFIED (docs); BLOCKED (credentials) |

Alternative: iPhone 17 Series Transparent case [4122](https://www.printdoors.com/products/4122) ($3.29, TPU), also without print-area data.

## 6. AirPods Case: Tiny Sidekick

| Field | Value | Label |
|---|---|---|
| Product | [AirPods 1or2 wireless headphone cover \| Plastic](https://www.printdoors.com/products/147) | VERIFIED |
| ID / code | 147 / Q8DEW7 | VERIFIED |
| Base cost | $1.80 (1-9), $1.66 (10-49), $1.58 (50+); promo $1.44 | VERIFIED |
| Variants | One Size (clear) | VERIFIED |
| Material | Flexible clear TPU (listed under "Plastic") | VERIFIED |
| Fits | Apple AirPods 1st and 2nd generation only | VERIFIED |
| AirPods 3 / 4 / Pro options | Searched the catalogue | NOT FOUND |
| Dimensions | 5.4 x 4.5 x 2.5 cm | VERIFIED |
| Print method | Spray UV printing | VERIFIED |
| Printable area | Front, 35 mm wide (square overlay) | VERIFIED |
| White underbase on clear case | Not stated | UNVERIFIED |
| Mockups | 5 images | VERIFIED |
| Production time | 1-3 days | VERIFIED |
| Origin | China | VERIFIED |
| US shipping (50 g) | Standard $5.29, 10-20 business days; Fast $8.03; Express $38.06 | VERIFIED |
| Single-unit fulfillment | Yes ("order can from one piece") | VERIFIED |
| Personalization | Per-order file via Open API | VERIFIED (docs); BLOCKED (credentials) |
