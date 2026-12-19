// Review submission (spec 2.1–2.4, 3.6–3.8; milestone M3).
// Nothing from the browser is trusted except: the session token (signed), a product id (checked
// against the order re-read from Shopify), the rating and the text. The order, line item, name
// and eligibility all come from Shopify at submission time.

import { Prisma } from "@prisma/client";
import db from "../db.server";
import { decrypt, encrypt } from "../lib/crypto.server";
import { displayName } from "../lib/display-name";
import { toGid } from "../lib/ids";
import { enqueue } from "../models/jobs.server";
import { confirmationEmail } from "./email/templates";
import { log } from "./logger.server";
import { ShopifyError, type AdminGraphql } from "./shopify-admin.server";
import { readSessionToken, reviewableProducts } from "./verification.server";

/** Exact customer-facing text (spec 3.8). */
export const SUBMITTED_MESSAGE = "Thank you for sharing your experience! Your review has been submitted and is waiting for approval.";
export const CONTENT_MIN = 1;
export const CONTENT_MAX = 5000;

export type SubmitResult =
  | { ok: true; message: string; remaining: number }
  | { ok: false; error: "session_expired" | "invalid_rating" | "invalid_content" | "invalid_product" | "not_eligible" | "already_reviewed" | "unavailable"; message: string };

const MESSAGES = {
  session_expired: "Your verification has expired. Please verify your order again.",
  invalid_rating: "Choose a rating from 1 to 5 stars.",
  invalid_content: `Write your review (up to ${CONTENT_MAX} characters).`,
  invalid_product: "Choose a product from your order.",
  not_eligible: "This product can't be reviewed for this order.",
  already_reviewed: "You've already reviewed this product for this order.",
  unavailable: "We couldn't submit your review right now. Please try again in a moment.",
} as const;

const fail = (error: Exclude<SubmitResult, { ok: true }>["error"]): SubmitResult => ({ ok: false, error, message: MESSAGES[error] });

export function parseRating(raw: unknown): number | null {
  const v = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*[1-5]\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
}

/** Plain text only: control characters removed (newlines kept), trimmed. Rendering escapes it. */
export function cleanContent(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return v.length >= CONTENT_MIN && Array.from(v).length <= CONTENT_MAX ? v : null;
}

export async function submitReview(
  input: { shop: string; sessionToken: unknown; productId: unknown; rating: unknown; content: unknown },
  graphql: () => Promise<AdminGraphql>,
  now = new Date(),
): Promise<SubmitResult> {
  const verificationId = readSessionToken(input.sessionToken, now);
  if (!verificationId) return fail("session_expired");
  const rating = parseRating(input.rating);
  if (rating === null) return fail("invalid_rating");
  const content = cleanContent(input.content);
  if (content === null) return fail("invalid_content");
  const productId = toGid("Product", input.productId);
  if (!productId) return fail("invalid_product");

  const v = await db.reviewVerification.findUnique({ where: { id: verificationId } });
  if (!v || !v.verifiedAt || v.supersededAt || v.consumedAt || !v.emailEncrypted) return fail("session_expired");

  let state;
  let liveOrder;
  try {
    const gq = await graphql();
    const res = await reviewableProducts(v.orderReference, v.emailHash, gq, now);
    if (!res) return fail("not_eligible");
    state = res.products;
    liveOrder = res.order;
  } catch (err) {
    log.warn("review.shopify_unavailable", { kind: err instanceof ShopifyError ? err.kind : "unknown" });
    return fail("unavailable");
  }
  const target = state.find((p) => p.productId === productId);
  if (!target) return fail("invalid_product");
  if (target.status === "ALREADY_REVIEWED") return fail("already_reviewed");
  if (!target.canReview) return fail("not_eligible");
  const lineItem = liveOrder.lineItems.find((li) => li.productId === productId && li.fulfilledQuantity > 0 && li.refundedQuantity < li.quantity);
  if (!lineItem) return fail("not_eligible");

  const email = decrypt(v.emailEncrypted);
  let reviewId: string;
  try {
    reviewId = await db.$transaction(async (tx) => {
      const review = await tx.review.create({
        data: {
          shopifyProductId: productId,
          shopifyOrderId: liveOrder.id,
          shopifyOrderLineItemId: lineItem.id,
          customerNameDisplay: displayName(liveOrder.customerFirstName, liveOrder.customerLastName),
          rating,
          content,
          status: "PENDING",
          verifiedPurchase: true,
        },
      });
      await tx.reviewCustomer.create({ data: { reviewId: review.id, emailEncrypted: encrypt(email), emailHash: v.emailHash } });
      await tx.reviewAuditLog.create({ data: { reviewId: review.id, actorType: "CUSTOMER", action: "submitted", newStatus: "PENDING" } });
      return review.id;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("already_reviewed");
    throw err;
  }

  const remaining = state.filter((p) => p.canReview && p.productId !== productId).length;
  if (remaining === 0) await db.reviewVerification.update({ where: { id: v.id }, data: { consumedAt: now, emailEncrypted: null } });
  await enqueue("send_email", input.shop, { message: encrypt(JSON.stringify(confirmationEmail(email, target.title))), kind: "confirmation" }, { maxAttempts: 5 });
  log.info("review.submitted", { review: reviewId });
  return { ok: true, message: SUBMITTED_MESSAGE, remaining };
}
