# 0006: Verification and submission defaults (M2, M3)

Date: 2026-12-19. Status: **accepted** under the owner's delegation (0005). Locked values from TTRM-SPEC-001 are marked "spec".

## Verification (spec 3.4, 3.5)
| Topic | Decision |
|---|---|
| Code | 6 digits from `crypto.randomInt`; only an HMAC-SHA256 (key `EMAIL_HASH_SECRET`, bound to the verification id) is stored. |
| Expiry | 5 minutes (spec). |
| Single use | spec. Enforced with a conditional update, so two concurrent requests can't both use one code. |
| Wrong codes | 5 per code, then the code is locked and a new one is needed. |
| New code | Supersedes every open code for the same order + email (spec). |
| Resend | At most one code per order + email per 60 s, 5 per 24 h. |
| Request limits | Start: 10/hour per order number, 30/hour per client address. Check: 60/hour per client address. Counters are keyed by HMACs, so the table holds no order numbers, emails or IPs. Client address = first `X-Forwarded-For` value Shopify's proxy sends; when absent, only the per-order limits apply. |
| No enumeration | `start` gives the same answer and the same shape (a random id when nothing matched) whether the order is unknown, belongs to another email, has nothing reviewable, or matched. All limits are counted before the order is read, so a limit hit reveals nothing either. Codes are emailed through the job queue, so timing and delivery errors don't differ by outcome. |
| When a code is sent | Only when the email matches the order and at least one product is eligible and not yet reviewed (spec 3.5 "after initial eligibility verification"). |
| Order source | Read live from Shopify by exact order name (spec 3.4 "resolves the order using Shopify"); the local copy is refreshed at the same time. Shopify unavailable → "try again" (spec 9.3). Orders older than 60 days aren't returned without `read_all_orders` (0005); the start message says so. |
| Session | After a correct code: a signed token (HMAC) valid 30 minutes. It allows reviews for the products of that one order only. |
| Retention (spec 9.2) | The typed email is kept AES-GCM encrypted on the verification only while it is needed (sending, and copying into `review_customers`), erased when the session ends, a newer code replaces it, or the code expires. Verification rows are deleted after 24 h; rate-limit rows after 25 h. `customers/redact` deletes them at once. |

## Submission (spec 2.1–2.4, 3.6–3.8)
| Topic | Decision |
|---|---|
| Trusted input | Session token, product id, rating, text. Order, line item, customer name and eligibility are re-read from Shopify at submission (spec 3.3, 3.6). |
| Rating | Integer 1–5; the strings "1"–"5" are accepted, anything else (4.5, "3.0", "5 stars") is refused. |
| Content | Plain text, 1 to 5,000 characters after trimming; control characters removed, CRLF normalised, more than one blank line collapsed. Rendering always escapes it. |
| Name | Abbreviation from the order's customer (spec 2.4, decision 0003). |
| Email | Copied encrypted into `review_customers` with its hash; never on the review row. |
| Audit | `submitted` by CUSTOMER with new status PENDING, in the same transaction as the review. |
| Duplicates | Database unique key (order + product); a concurrent duplicate gets "already reviewed". |
| Confirmation | Exact spec 3.8 text on screen; the email says the same and never "published". Sent by the job queue (5 tries). |

## Email (spec 3.5)
Resend (owner approval). Two messages only: the code and the confirmation. Sender default `Typetees <reviews@typetees.com>` (`EMAIL_FROM`). Without `RESEND_API_KEY` nothing is sent; on the dev service only, `EMAIL_TRANSPORT=dev_outbox` with `ALLOW_DEV_OUTBOX=true` stores messages encrypted for the embedded admin page so the flow can be tested before the Resend account exists. Codes and addresses are never logged.
