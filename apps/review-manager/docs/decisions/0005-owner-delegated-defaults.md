# 0005: Product defaults decided under the owner's delegation

Date: 2026-12-19. Status: **accepted**. On 2026-12-19 the owner delegated every decision that is not core architecture or platform (hosting, Shopify, storage). These close the open questions from M1; spec TTRM-SPEC-001 rules stay as written.

| Topic | Decision |
|---|---|
| Title on the review form | The product title (from `products`). The variant bought may appear as a small secondary line. |
| `read_all_orders` | Not requested for MVP. Shopify only returns orders from the last 60 days without it, so older orders can't be verified; the form says so plainly instead of claiming the order does not exist. |
| `write_products` | Added in M5 only, solely to write the rating/count metafields the theme reads. |
| `customers/redact` | Behaviour in 0004 kept: the review stays, a published review is hidden, the name becomes "Verified Customer", email ciphertext and hashes are erased. No hard delete (the database forbids review deletion by design). |
| `shop/redact` | Recorded and logged only (0004). |
| Eligibility (0003) | Confirmed as written. |
| Email provider | Resend (owner approval 2026-12-19) for OTP codes and the submission confirmation only. No invitation or reminder emails (Phase 2). Sender default `Typetees <reviews@typetees.com>`; the owner can change it. |
| Dev Postgres stale password variables | Left untouched: the `postgres` service is shared and not ours, and web-dev works. Recorded in `docs/infrastructure/REVIEW_MANAGER_RAILWAY.md`. |
