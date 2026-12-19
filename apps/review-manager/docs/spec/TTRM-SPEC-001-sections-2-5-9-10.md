# Excerpt of TTRM-SPEC-001 v1.0, approved 19 Dec 2026, business workflow locked. Any change needs owner approval.

Sections 2–5, 9 and 10 (M2–M6) as provided from the owner's spec on 2026-12-19.

# 2. LOCKED BUSINESS RULES
## 2.1 Customer eligibility
A customer can submit a review only when all of: 1) the Shopify order exists; 2) the order belongs to the submitted email address; 3) the order has been paid in full; 4) the order has not been cancelled; 5) the requested product exists in that order; 6) the product has not been fully refunded; 7) the customer's email has been successfully verified; 8) the same order-product combination has not already received a review.
For partially refunded products, eligibility remains valid unless the product has been fully refunded. For partially fulfilled orders, only eligible products that have been fulfilled may be reviewed. Shopify fulfillment status must not be interpreted as proof that the customer physically received the package.
## 2.2 Review uniqueness
One review per Shopify Order ID + Shopify Product ID. Examples: Order #1001 with Product A and B: two reviews. Order #1001 with Product A quantity 2: one review for A. Order #1002 with Product A: another review for A. The database must enforce this with a unique constraint.
## 2.3 Review content
Rating: required, integer 1-5. Review content: required. Review title: not in MVP. Customer name: automatically derived from Shopify order. Customer email: verified, private. Product ID: system-generated association. Order ID: system-generated association. Photo/video: not supported.
## 2.4 Customer display name
Public review shows an abbreviated name: Emily Johnson -> Emily J.; Michael Brown -> Michael B.; David -> David; missing name -> Verified Customer. Never display the complete email address or full name publicly.
## 2.5 Review publication
All customer-submitted reviews start PENDING. Only Admin can approve. Only PUBLISHED reviews appear on the storefront. Only published reviews contribute to average rating, total review count, rating distribution.
## 2.6 Review states
PENDING (awaiting moderation, not public); PUBLISHED (approved, public); REJECTED (not approved, not public); HIDDEN (previously published but hidden, not public). Allowed transitions: PENDING->PUBLISHED, PENDING->REJECTED, PUBLISHED->HIDDEN, HIDDEN->PUBLISHED. Rejected reviews cannot be published through an ordinary status update; a separate re-review workflow would require future approval. Review records must not be physically deleted during normal moderation.

# 3. CUSTOMER BUSINESS WORKFLOW
## 3.1 Journey
Product Page -> Write a Review -> Order Verification -> Email OTP -> Product Selection -> Write Review -> Submit -> Pending Approval
## 3.2 Product page
Shows product name, average star rating, number of published reviews, Write a Review action, Customer Reviews section. If no published reviews: show an empty review state, do not fabricate a zero-review rating, keep Write a Review available.
## 3.3 Write a Review
Customer provides Shopify Order Number and Email Address. The application must not trust Product ID, Order ID, customer identity, or eligibility values supplied by the browser. All eligibility checks are server-side.
## 3.4 Order verification
Backend: 1) normalizes the email; 2) resolves the order using Shopify; 3) verifies financial status; 4) checks cancellation; 5) checks product-level refund status; 6) checks fulfillment eligibility; 7) verifies the email matches the order email; 8) identifies eligible products; 9) checks duplicate review records. Do not disclose whether a particular order or email belongs to another person. Use generic error messages for unsuccessful verification.
## 3.5 Email OTP
After initial eligibility verification: 1) generate a cryptographically secure OTP; 2) send it to the order email address; 3) store only a securely hashed OTP or equivalent protected value; 4) associate it with the order and email verification session; 5) enforce expiration and attempt limits.
Locked defaults: OTP expiration 5 minutes; single-use; failed attempts rate-limited; resend requests rate-limited; a new OTP invalidates the previous OTP; OTP must never appear in application logs. OTP email is a transactional security message, not a marketing invitation.
## 3.6 Product selection
After successful verification: display eligible products from the verified order with name and thumbnail where available; customer selects a product; multiple different products in the same order can be reviewed. Already-reviewed products are disabled or clearly marked. The backend repeats eligibility and duplicate checks at submission time.
## 3.7 Review form
Star rating 1-5; review content required; display name auto-generated; product auto-selected; order reference internal. No title, no image upload. Validation: integer rating 1-5; content not empty; reasonable content-length limits; reject malformed requests; prevent duplicate submissions.
## 3.8 Submission
On success: 1) create review record; 2) status PENDING; 3) associate verified order and product; 4) store abbreviated display name; 5) store verified purchase indicator; 6) create audit/event record; 7) return success. Customer-facing confirmation text exactly: "Thank you for sharing your experience! Your review has been submitted and is waiting for approval." The customer must not be told the review has been published.

# 4. ADMIN BUSINESS WORKFLOW
## 4.1 Dashboard
Total Reviews, Published Reviews, Pending Reviews, Average Rating, Reviews Today, Reviews This Month. All metrics from actual database records.
## 4.2 Review management
View all, search, filter by product, rating, status, date; open detail; approve; reject; hide; restore hidden.
## 4.3 Review detail
Display name; private email (authorized Admin only); product; Shopify order reference; rating; content; verified purchase status; submission timestamp; current status; moderation history. Admin actions permission-checked on the backend.
## 4.4 Moderation logic
APPROVE: PENDING->PUBLISHED, set published timestamp, update rating summary, record Admin identity and action. REJECT: PENDING->REJECTED, not public, not in rating, record reason if supplied. HIDE: PUBLISHED->HIDDEN, remove from public, recalculate summary. RESTORE: HIDDEN->PUBLISHED, recalculate summary. Every moderation action generates an audit log.

# 5. STOREFRONT DISPLAY WORKFLOW
## 5.1 Star Rating widget
Under product title or another configurable position. Five-star visualization, average rating, total published count, link/anchor to review section. Example: 5 stars 4.8 (126 reviews).
## 5.2 Review Summary widget
Average rating, total published reviews, distribution of 1-5 star reviews; percentages from published reviews only.
## 5.3 Review List widget
Each review: abbreviated name, rating, content, Verified Purchase label, publication date. Sorting: newest first (default), oldest first. Filtering: all ratings, 5, 4, 3, 2, 1 stars. Pagination or Load More.
## 5.4 Public data restrictions
Storefront endpoints never expose: customer email, full customer name, Shopify order ID, internal Admin identity, moderation notes, pending/rejected/hidden reviews, OTP or verification information.

# 9. SECURITY, PRIVACY AND ERROR HANDLING
## 9.1 Security (mandatory)
Shopify OAuth/session validation; Admin authorization; customer verification sessions; OTP hashing, expiration, attempt limits, resend limits; rate limiting; input validation; XSS protection; SQL injection prevention; CSRF protection where applicable; secure secret management; HMAC validation for Shopify webhooks; private customer data protection.
## 9.2 Privacy
Collect only necessary customer information; never expose private data through public APIs; support applicable Shopify privacy webhooks; define retention policies; process customer data deletion requests appropriately; do not retain OTP data longer than necessary; keep review data and personal data logically separable where feasible.
## 9.3 Error scenarios
Order not found: generic verification failure. Email mismatch: generic verification failure. Order not paid: reject eligibility. Order cancelled: reject eligibility. Product fully refunded: reject. Product not in order: reject. Product not fulfilled: reject. OTP incorrect: allow retry within limit. OTP expired: require new OTP. OTP delivery failure: controlled error and limited retry. Duplicate review: reject. Shopify API unavailable: fail safely, never assume eligibility. Webhook duplicate: process idempotently. Admin unauthorized: deny. Database failure: roll back incomplete transaction. Product deleted: retain review records, suppress storefront display.

# 10. MILESTONE ACCEPTANCE (M2-M6)
M2 Customer Verification. Deliverables: order lookup, email matching, eligibility validation, OTP delivery, OTP verification, rate limiting. Acceptance: valid customers can verify; invalid customers cannot proceed; expired OTP cannot be reused; OTP cannot be reused after successful verification; sensitive information not leaked.
M3 Review Submission. Deliverables: eligible product selection, rating form, content validation, review creation, duplicate prevention. Acceptance: valid review created as PENDING; duplicate blocked; invalid rating blocked; empty content blocked; customer cannot manipulate order or product references.
M4 Admin Review Management. Deliverables: dashboard, listing, search and filters, detail, Approve/Reject/Hide/Restore, audit logging. Acceptance: unauthorized users cannot moderate; transitions follow locked rules; all moderation actions recorded; published calculations correct.
M5 Storefront Integration. Deliverables: Star Rating block, Review Section block, distribution, list, sorting and filtering, pagination (Theme App Extension app blocks, Theme Editor compatible, no manual theme code edits, responsive, configurable placement, lazy loading, accessible star controls, performance-conscious). Acceptance: only Published displayed; average correct; hidden and rejected excluded; public endpoints expose no private info; works on desktop and mobile.
M6 Testing and Production Readiness. Deliverables: unit, integration, end-to-end, security, webhook failure tests; backup and recovery procedures; production deployment documentation. Acceptance: all critical rules have automated tests; no known critical security issue; no duplicate review creation under concurrent requests; rating summaries rebuildable; production configuration verified; rollback documented.
MVP exclusions (section 1.3, do not build): photo/video reviews, automated invitation campaigns, reminder emails, customer review editing, customer deletion interface, public customer accounts, multi-store, AI generation/rewriting, AI sentiment, Q and A, third-party import, advanced marketing analytics, incentives/rewards.
