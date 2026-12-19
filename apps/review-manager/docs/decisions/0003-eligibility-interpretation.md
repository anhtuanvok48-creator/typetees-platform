# 0003: Eligibility details the spec leaves open

Date: 2026-12-19. Status: **default chosen, owner confirmation requested** (spec rule 11.15). Implemented in `app/services/eligibility.ts`.

| Topic | Default |
|---|---|
| "Paid in full" | `displayFinancialStatus` is `PAID` or `PARTIALLY_REFUNDED`. `REFUNDED` (whole order refunded) is not eligible even if no line item was refunded (fail closed). |
| Fulfilled | At least one unit of the line item is in a fulfillment with status `SUCCESS`. Not treated as proof of delivery. |
| Product on several line items | One review (spec 2.2). Fully refunded when refunded units >= ordered units across all its line items. Eligible when not fully refunded and at least one of its line items is eligible; the review is attached to that line item. |
| Display name source | The name comes from the order's customer record only (`order.customer`, which Shopify API 2026-10 gates behind the `read_customers` scope); no address is read. A guest order without a customer shows "Verified Customer". A last name alone shows "Verified Customer" (showing it would expose the full surname). Only the abbreviation is stored. |
| Orders with more than 100 line items | Not decided: the order is refused (fail closed) rather than read partially. |
