# 0004: Personal data storage and privacy webhooks

Date: 2026-12-19. Status: storage accepted; redact behaviour **default, owner confirmation requested**.

- `orders` stores no email address: only `email_hash`, an HMAC-SHA256 keyed with `EMAIL_HASH_SECRET`. No customer names are stored for orders.
- The verified email of a reviewer is stored once, AES-256-GCM encrypted (`DATA_ENCRYPTION_KEY`), in `review_customers`, apart from the review (spec 9.2 "logically separable").
- OTP codes will be stored only as hashes (M2). Logs strip query strings and never include emails or codes.
- `customers/redact`: review kept (spec 2.6), email ciphertext/hash removed, display name set to "Verified Customer", a published review is hidden with an audit entry and the rating recomputed, verification rows and order email hashes deleted.
- `shop/redact`: recorded and logged only; no automatic deletion of the store's review history (owner decision pending; Shopify sends it 48 hours after uninstall).
- `customers/data_request`: the matching review ids are logged for the merchant to answer the request.
