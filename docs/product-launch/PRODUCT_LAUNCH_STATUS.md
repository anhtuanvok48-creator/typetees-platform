# Launch status: first six products

Updated 2026-12-12. Branch `feat/first-six-products` (not pushed, not deployed). Nothing was published, ordered, purchased or changed on production (store, theme, app or Railway).

## Summary

| # | Product | Supplier SKU | Cost | Retail | Margin* | Artwork | Personalization | Shopify (dev store) | Status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Skate Club Sticker Sheet | PrintDoors 7066 / 5W6BZI | $1.30 | $12 | 37.6% | Done | Nickname on the nameplate sticker | Draft | PROVISIONAL: kiss-cut of 6 shapes unconfirmed |
| 2 | Tropical After Hours Hawaiian Shirt | 2254 / NE2IVD | $10.77 | $49 | 51.5-55.4% | Done (5 panels) | Initials in the chest badge | Draft, XS-5XL | PROVISIONAL: panel sizes derived |
| 3 | Daily Mood Club Mug | 2891 / 8UBMSB | $7.60 | $26 | 30.2-45.4% | Done | Mood (6 slogans) + name | Draft, Black / Navy | READY FOR REVIEW |
| 4 | Stay Hydrated Club Tumbler | 6796 / CFIXS4 | $8.90 | $34 | 37.4-53.7% | Done | Name | Draft | READY FOR REVIEW (wrap vs one side to confirm) |
| 5 | Pixel Playground Phone Case | 4239 / AYTZRN | $3.00 | $29 | 65.6-66.4% | Done | Name or initials | Draft, 4 iPhone 17 models | PROVISIONAL: no cut-out template |
| 6 | Tiny Sidekick AirPods Case | 147 / Q8DEW7 | $1.80 | $19 | 58.2% | Done | Initials | Draft | PROVISIONAL: AirPods 1/2 only |

*Gross margin after supplier cost, US shipping and a 2.9% + $0.30 card fee, with free shipping to the customer. Details: [PRODUCT_COMPARISON.md](PRODUCT_COMPARISON.md).

## Completed (verified)

- Supplier research for all six categories with VERIFIED / UNVERIFIED / NOT FOUND / BLOCKED labels: [PRINTDOORS_PRODUCT_RESEARCH.md](PRINTDOORS_PRODUCT_RESEARCH.md). Shipping costs re-checked against PrintDoors' calculator.
- Customizer "locked artwork" mode, built into the existing customizer (no rewrite, existing free-form templates unchanged): artwork per print area, up to two text or choice zones, server-side rebuild of the printed text, shrink-to-fit with real font metrics, render job that prints on top of the full-resolution artwork. 10 new unit tests; full `npm run check` passes.
- Original artwork for all six products, print masters at PrintDoors' sizes, vector sources, blank stage images and personalized previews: `design/`. Spec per product (concept brief, artwork, zones, production files): `design/<n>-<product>/SPEC.md`.
- Dev store (typetees-development.myshopify.com): six DRAFT products with title, English description, variants, SKUs, price, unit cost, weight, gallery previews, customizer template (database row and `$app:customizer` metafield), `$app:fulfillment` mapping and the `customizable` tag. Re-running the script updates them in place (checked: no duplicates). End-to-end render from the dev-store configuration produced correct print files.

## Provisional (not production-ready yet)

- Retail prices are proposals; Ryan to approve.
- Sticker sheet: needs PrintDoors to confirm one sheet can be cut into six separate shapes. If not, the sheet prints as one custom-shape sticker.
- Hawaiian panels: derived from the print-area overlays; check in the PrintDoors designer, especially the chest badge position against the button placket.
- Phone and AirPods: white underbase under the colors (black silicone, clear TPU) is not stated; artwork may print darker. Phone camera area kept free by assumption.
- Tumbler: description says single-sided print while the print area is about the full wrap.
- Product images are flat illustrations, not photo mockups. PrintDoors' mockup generator needs an account.
- The dev store uses VND, so prices show as ₫12 and unit costs are rounded to whole units there. The figures are correct in USD.

## Blockers

| Blocker | Impact | Who |
|---|---|---|
| PrintDoors account and Open API credentials (`app_key`/`app_secret`, issued by PrintDoors) | No designer proofs, no mockup generator, no automated order flow. Fulfillment is manual for now | Ryan: open an account and request API access |
| Official design templates | PrintDoors says they no longer provide downloadable templates; sizes come from public product data | PrintDoors designer (needs account) |
| `write_files` app scope (not requested) | Artwork lives on an internal draft product ("Typetees artwork library") instead of Shopify Files. Works, but must stay a draft | Optional: add the scope before production |

## Shopify: what exists and what is manual

Created on the dev store by `npm run launch:dev` (in `apps/typetees-customizer`; `-- --dry-run` prints the plan). The script refuses any store other than typetees-development and only edits products that are still drafts.

- Six launch products (DRAFT) plus "Typetees artwork library (internal, do not publish)" (DRAFT) that holds the print masters and stage images.
- Not created: collections, sales channel publishing, shipping profiles, product photos from PrintDoors.

To launch on production, after approval:

1. Approve prices and copy (product descriptions are in `catalog.ts`).
2. Confirm the open points above with PrintDoors, ideally by checking a proof in their designer.
3. Point the script at production only with an explicit change: it is hard-wired to the dev store on purpose. Production also needs the artwork hosted (Files with `write_files`, or the same internal draft product).
4. Create the collections (Skate Club Collection, Tropical After Hours, Daily Mood Club, Stay Hydrated Club, Pixel Playground, Tiny Sidekick) and publish the products to the Online Store.
5. Set shipping rates; US delivery times differ (mug and tumbler 4-7 business days, the rest 10-20 on standard).
6. Fulfil orders manually as described in [PRODUCT_TECHNICAL_SPECIFICATIONS.md](PRODUCT_TECHNICAL_SPECIFICATIONS.md#fulfillment-manual-until-the-printdoors-api-is-unlocked).

## Next actions

1. Ryan: approve or adjust retail prices (sticker sheet margin is the thinnest; consider $14 or a free-shipping threshold).
2. Ryan: PrintDoors account and API access request; then check the six products in their designer.
3. Ryan: review the six drafts in the dev store admin and the customizer on the product pages (theme preview), and say which ones to take to production.
4. Then: publish on production only after explicit approval, and build the PrintDoors order integration once credentials exist.
