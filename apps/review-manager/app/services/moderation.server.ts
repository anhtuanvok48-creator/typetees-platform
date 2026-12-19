// Moderation (spec 2.6, 4.4; milestone M4). Each action is one transaction: a conditional status
// update (so two admins can't both act on a stale view), the audit entry, and the product's rating
// summary rebuilt from PUBLISHED reviews. The database triggers enforce the same transitions.

import db from "../db.server";
import { rebuildRatingSummary } from "./rating-summary.server";
import { log } from "./logger.server";
import type { ReviewStatus } from "@prisma/client";

export type ModerationAction = "approve" | "reject" | "hide" | "restore";

export const TRANSITIONS: Record<ModerationAction, { from: ReviewStatus; to: ReviewStatus }> = {
  approve: { from: "PENDING", to: "PUBLISHED" },
  reject: { from: "PENDING", to: "REJECTED" },
  hide: { from: "PUBLISHED", to: "HIDDEN" },
  restore: { from: "HIDDEN", to: "PUBLISHED" },
};

import { REASON_MAX } from "../lib/moderation-limits";
export { REASON_MAX };

export type ModerationResult =
  | { ok: true; status: ReviewStatus }
  | { ok: false; error: "invalid_action" | "not_found" | "stale" | "no_actor"; message: string };

export function isModerationAction(v: unknown): v is ModerationAction {
  return typeof v === "string" && v in TRANSITIONS;
}

/** actorId: the Shopify staff user id from the admin session token ("shopify-user:<id>"). */
export async function moderate(reviewId: string, action: unknown, actorId: string | null, reason?: unknown, now = new Date()): Promise<ModerationResult> {
  if (!isModerationAction(action)) return { ok: false, error: "invalid_action", message: "Unknown action." };
  if (!actorId) return { ok: false, error: "no_actor", message: "Couldn't identify the staff member. Reload the page and try again." };
  const t = TRANSITIONS[action];
  const cleanReason = typeof reason === "string" ? reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, REASON_MAX) || null : null;

  return db.$transaction(async (tx) => {
    const review = await tx.review.findUnique({ where: { id: reviewId }, select: { id: true, status: true, shopifyProductId: true } });
    if (!review) return { ok: false as const, error: "not_found" as const, message: "Review not found." };
    const changed = await tx.review.updateMany({
      where: { id: reviewId, status: t.from },
      data: {
        status: t.to,
        moderatedBy: actorId,
        moderatedAt: now,
        // spec 4.4: approve sets the published time; restore keeps the original one.
        ...(action === "approve" ? { publishedAt: now } : {}),
      },
    });
    if (changed.count !== 1) {
      return { ok: false as const, error: "stale" as const, message: `This review is ${review.status.toLowerCase()} now, so it can't be ${action === "approve" ? "approved" : action === "reject" ? "rejected" : action === "hide" ? "hidden" : "restored"}. Reload to see the latest.` };
    }
    await tx.reviewAuditLog.create({
      data: { reviewId, actorType: "ADMIN", actorId, action, oldStatus: t.from, newStatus: t.to, reason: action === "reject" || action === "hide" ? cleanReason : null },
    });
    if (t.from === "PUBLISHED" || t.to === "PUBLISHED") await rebuildRatingSummary(review.shopifyProductId, tx);
    log.info("review.moderated", { review: reviewId, action });
    return { ok: true as const, status: t.to };
  });
}

/** Records that a staff member revealed the private email (spec 4.3, 9.2). */
export async function auditEmailView(reviewId: string, actorId: string) {
  await db.reviewAuditLog.create({ data: { reviewId, actorType: "ADMIN", actorId, action: "viewed_email" } });
}
