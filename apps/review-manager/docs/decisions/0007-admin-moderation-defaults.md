# 0007: Admin moderation defaults (M4)

Date: 2026-12-19. Status: **accepted** under the owner's delegation (0005).

| Topic | Decision |
|---|---|
| Home page | The dashboard (spec 4.1) is the app's home; setup and sync moved to "Setup and sync". |
| Metrics | Counted from the review records on each page load. Average = published reviews only, two decimals; "No published reviews" instead of 0. "Today" / "this month" use the shop's time zone from Shopify (`shop.ianaTimezone`), UTC if it can't be read. |
| Staff identity | Shopify's admin session token names the staff user (`sub`); stored as `shopify-user:<id>` in `moderated_by` and the audit log. No action is taken without it. |
| Who may moderate | Any staff member Shopify lets open the app (Shopify's own app permissions). A finer role model needs online tokens; left for later if the owner wants it. |
| Private email (spec 4.3) | Hidden by default. "Show private email" decrypts it for that one view and writes a `viewed_email` audit entry with the staff id. |
| Transitions | Exactly spec 2.6. Conditional update in the transaction (a second admin acting on a stale page gets "reload"), plus the database triggers. Rejected is final. |
| Reasons | Optional for reject and hide, internal only, control characters removed, 500 characters max. |
| Publish time | Set on approve; restore keeps the original publish time (spec 4.4 only says approve sets it). |
| Rating summary | Rebuilt from PUBLISHED reviews inside the same transaction whenever a review enters or leaves PUBLISHED. |
| List | 25 per page, newest first. Search covers review text, display name, product title and exact order number. Dates filter on submission date (UTC days). |
