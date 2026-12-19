// Shopify mandatory privacy webhooks (spec 9.2).
//
// customers/data_request: list what the app holds for that email (logged for the merchant to answer).
// customers/redact: erase personal data but keep the review record (reviews are never deleted, spec 2.6):
//   email ciphertext and hash removed, display name -> "Verified Customer", a PUBLISHED review is HIDDEN
//   (with an audit entry), pending OTP codes for that email deleted, order email hashes cleared.
//   Owner confirmation pending (Open question Q5); until then this is the default.
// shop/redact: recorded only. Automatic deletion of all review data for the store is NOT done,
//   because this is the owner's own store and an accidental uninstall must not wipe the review
//   history. Owner decision pending (Open question Q9); see docs/OPERATIONS.md.

import db from "../db.server";
import { emailHash, normalizeEmail } from "../lib/crypto.server";
import { FALLBACK_DISPLAY_NAME } from "../lib/display-name";
import { toGid } from "../lib/ids";
import { rebuildRatingSummary } from "./rating-summary.server";
import { log } from "./logger.server";

interface CustomerPrivacyPayload {
  customer?: { id?: unknown; email?: unknown };
  orders_to_redact?: unknown[];
  orders_requested?: unknown[];
}

export async function handleDataRequest(shop: string, payload: CustomerPrivacyPayload) {
  const email = normalizeEmail(payload.customer?.email);
  const reviews = email
    ? await db.reviewCustomer.findMany({ where: { emailHash: emailHash(email) }, select: { reviewId: true } })
    : [];
  log.info("privacy.data_request", { shop, reviewIds: reviews.map((r) => r.reviewId) });
  return reviews.map((r) => r.reviewId);
}

export async function handleCustomerRedact(shop: string, payload: CustomerPrivacyPayload, now = new Date()) {
  const email = normalizeEmail(payload.customer?.email);
  const hash = email ? emailHash(email) : null;
  const orderIds = (payload.orders_to_redact ?? []).map((o) => toGid("Order", o)).filter((v): v is string => Boolean(v));

  const reviewIds = new Set<string>();
  if (hash) for (const r of await db.reviewCustomer.findMany({ where: { emailHash: hash }, select: { reviewId: true } })) reviewIds.add(r.reviewId);
  if (orderIds.length) for (const r of await db.review.findMany({ where: { shopifyOrderId: { in: orderIds } }, select: { id: true } })) reviewIds.add(r.id);

  for (const id of reviewIds) {
    await db.$transaction(async (tx) => {
      const review = await tx.review.findUniqueOrThrow({ where: { id } });
      await tx.reviewCustomer.updateMany({ where: { reviewId: id }, data: { emailEncrypted: null, emailHash: null, redactedAt: now } });
      const hide = review.status === "PUBLISHED";
      await tx.review.update({
        where: { id },
        data: { customerNameDisplay: FALLBACK_DISPLAY_NAME, ...(hide ? { status: "HIDDEN", moderatedBy: "system:customers_redact", moderatedAt: now } : {}) },
      });
      await tx.reviewAuditLog.create({
        data: {
          reviewId: id,
          actorType: "SYSTEM",
          actorId: "customers/redact",
          action: "REDACT",
          oldStatus: review.status,
          newStatus: hide ? "HIDDEN" : review.status,
          reason: "Shopify customer data erasure request",
        },
      });
      if (hide) await rebuildRatingSummary(review.shopifyProductId, tx);
    });
  }
  if (hash) await db.reviewVerification.deleteMany({ where: { emailHash: hash } });
  if (orderIds.length) {
    await db.order.updateMany({ where: { shopifyOrderId: { in: orderIds } }, data: { emailHash: null } });
    await db.reviewVerification.deleteMany({ where: { orderReference: { in: orderIds } } });
  }
  if (hash) await db.order.updateMany({ where: { emailHash: hash }, data: { emailHash: null } });
  log.info("privacy.customer_redacted", { shop, reviews: reviewIds.size, orders: orderIds.length });
  return { reviews: reviewIds.size };
}

export async function handleShopRedact(shop: string) {
  log.warn("privacy.shop_redact_received", { shop, action: "recorded only; owner must decide on deletion (docs/OPERATIONS.md)" });
}
