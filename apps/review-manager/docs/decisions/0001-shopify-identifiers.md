# 0001: Shopify identifiers are stored as GraphQL GIDs

Date: 2026-12-19. Status: accepted (spec 7.2 asks for one consistent format).

- Orders, products, line items: `gid://shopify/Order/123`, `gid://shopify/Product/456`, `gid://shopify/LineItem/789`, in every table.
- REST webhook payloads carry numeric ids; `app/lib/ids.ts#toGid` converts them, and rejects anything that is not a positive integer or a GID of the expected type.
- The order name (`#1001`) is stored only as `orders.shopify_order_name`, for display and for looking up the number a customer types. It is never used as a key.
- Reasons: the Admin GraphQL API (the only API the app calls) returns and accepts GIDs; the Customizer app already uses GIDs, so data can be compared across apps without conversion.
