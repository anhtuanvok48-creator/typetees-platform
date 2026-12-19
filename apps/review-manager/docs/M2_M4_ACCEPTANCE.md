# M2–M4 acceptance (verification, submission, moderation)

Date: 2026-12-19. Dev app on `typetees-development.myshopify.com`, Railway `review-manager-dev`, email transport `dev_outbox` (Resend not yet configured).

## Automated
`npm test`: 111/111 pass (PGlite PostgreSQL, real Shopify library for proxy signatures). `npm run typecheck` clean, `npm run build` OK.
Covers: OTP hash-only storage, 5-min expiry, single use, 5-try lock, supersede, resend cooldown/daily cap, rate limits that reveal nothing, identical answers for no match, Shopify outage, email retry; submission re-check against Shopify, duplicates (also concurrent), rating/content validation, forged/expired session, refunded/unfulfilled items, email erased after last review; proxy signature (unsigned/forged/tampered refused), JSON-only bodies; moderation transitions, stale/concurrent actions, audit with staff id, rating summary, metrics in shop time zone, list filters/search; Resend error mapping.

## Live (as a customer and as staff)
| # | Check | Result |
|---|---|---|
| L1 | `/apps/reviews` renders inside the theme (storefront preview) | Pass |
| L2 | Unsigned POST to `/proxy/api/verify/start` | 400, Pass |
| L3 | #1014 + wrong email → generic message, no email sent | Pass |
| L4 | Wrong code → "That code isn't valid…" | Pass |
| L5 | Test order #1015 (sample customer, tag "TTRM test", mug fulfilled, case not): code delivered via job queue | Pass |
| L6 | Correct code → product list: mug "Ready to review", case "Not delivered yet" (no button) | Pass |
| L7 | 4★ review with HTML in text → exact spec 3.8 message; text stored and shown as plain text | Pass |
| L8 | Confirmation email (waiting for approval, never "published") | Pass |
| L9 | New code request when nothing is left to review → generic message, nothing sent | Pass |
| L10 | Dashboard counts (1 total, 1 pending, today/month in Asia/Ho_Chi_Minh) | Pass |
| L11 | Approve → Published + publish time; Hide with reason; Restore; history shows staff id and reason | Pass |

## Open
- Resend account, `RESEND_API_KEY` on `review-manager-dev`, sending domain verification (owner).
- M5 storefront display (theme app extension, rating widget) next.
