import { h, setupHarness } from "../harness";
import { describe, expect, it } from "vitest";
import { rebuildAllRatingSummaries, rebuildRatingSummary } from "../../services/rating-summary.server";

setupHarness();

const P = "gid://shopify/Product/500";
let n = 0;
function reviewData(over: Record<string, unknown> = {}) {
  n++;
  return { shopifyProductId: P, shopifyOrderId: `gid://shopify/Order/${n}`, shopifyOrderLineItemId: `gid://shopify/LineItem/${n}`, customerNameDisplay: "Emily J.", rating: 5, content: "Great mug", ...over };
}

describe("database rules (spec 2.2, 2.3, 2.6, 7.2)", () => {
  it("one review per order + product, even under concurrent inserts", async () => {
    const base = reviewData();
    const results = await Promise.allSettled([1, 2, 3].map(() => h.client.review.create({ data: { ...base } })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(2);
    for (const r of rejected) expect((r.reason as { code?: string }).code).toBe("P2002");
    // Same order, other product: allowed. Other order, same product: allowed.
    await h.client.review.create({ data: { ...base, shopifyProductId: "gid://shopify/Product/501" } });
    await h.client.review.create({ data: { ...reviewData() } });
    expect(await h.client.review.count()).toBe(3);
  });

  it.each([0, 6, -1])("rating %s is refused", async (rating) => {
    await expect(h.client.review.create({ data: reviewData({ rating }) })).rejects.toThrow(/reviews_rating_range/);
  });

  it("blank content is refused", async () => {
    await expect(h.client.review.create({ data: reviewData({ content: "   " }) })).rejects.toThrow(/reviews_content_not_blank/);
  });

  it("a new review cannot start as PUBLISHED", async () => {
    await expect(h.client.review.create({ data: reviewData({ status: "PUBLISHED", publishedAt: new Date() }) })).rejects.toThrow(/must start as PENDING/);
  });

  it("allows only the locked status transitions", async () => {
    const r = await h.client.review.create({ data: reviewData() });
    const set = (status: "PENDING" | "PUBLISHED" | "REJECTED" | "HIDDEN") =>
      h.client.review.update({ where: { id: r.id }, data: { status, publishedAt: status === "PUBLISHED" ? new Date() : undefined } });
    await expect(set("HIDDEN")).rejects.toThrow(/PENDING -> HIDDEN is not allowed/);
    await set("PUBLISHED");
    await expect(set("PENDING")).rejects.toThrow(/not allowed/);
    await expect(set("REJECTED")).rejects.toThrow(/not allowed/);
    await set("HIDDEN");
    await set("PUBLISHED");

    const r2 = await h.client.review.create({ data: reviewData() });
    await h.client.review.update({ where: { id: r2.id }, data: { status: "REJECTED" } });
    await expect(h.client.review.update({ where: { id: r2.id }, data: { status: "PUBLISHED", publishedAt: new Date() } })).rejects.toThrow(/REJECTED -> PUBLISHED/);
  });

  it("PUBLISHED needs a published timestamp", async () => {
    const r = await h.client.review.create({ data: reviewData() });
    await expect(h.client.review.update({ where: { id: r.id }, data: { status: "PUBLISHED" } })).rejects.toThrow(/reviews_published_has_timestamp/);
  });

  it("order and product of a review cannot be changed", async () => {
    const r = await h.client.review.create({ data: reviewData() });
    await expect(h.client.review.update({ where: { id: r.id }, data: { shopifyProductId: "gid://shopify/Product/9" } })).rejects.toThrow(/cannot change/);
  });

  it("reviews are never deleted and the audit log is append-only", async () => {
    const r = await h.client.review.create({ data: reviewData() });
    await expect(h.client.review.delete({ where: { id: r.id } })).rejects.toThrow(/never deleted/);
    const log = await h.client.reviewAuditLog.create({ data: { reviewId: r.id, actorType: "CUSTOMER", action: "SUBMIT", newStatus: "PENDING" } });
    await expect(h.client.reviewAuditLog.update({ where: { id: log.id }, data: { reason: "x" } })).rejects.toThrow(/append-only/);
    await expect(h.client.reviewAuditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
  });

  it("rating summary counts only PUBLISHED reviews and can be rebuilt", async () => {
    const mk = async (rating: number, status: "PENDING" | "PUBLISHED" | "REJECTED" | "HIDDEN") => {
      const r = await h.client.review.create({ data: reviewData({ rating }) });
      if (status === "PUBLISHED" || status === "HIDDEN") await h.client.review.update({ where: { id: r.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
      if (status === "HIDDEN") await h.client.review.update({ where: { id: r.id }, data: { status: "HIDDEN" } });
      if (status === "REJECTED") await h.client.review.update({ where: { id: r.id }, data: { status: "REJECTED" } });
    };
    await mk(5, "PUBLISHED");
    await mk(4, "PUBLISHED");
    await mk(4, "PUBLISHED");
    await mk(1, "PENDING");
    await mk(1, "REJECTED");
    await mk(2, "HIDDEN");
    const s = await rebuildRatingSummary(P, h.client);
    expect(s).toMatchObject({ publishedReviewCount: 3, ratingSum: 13, oneStarCount: 0, twoStarCount: 0, fourStarCount: 2, fiveStarCount: 1 });
    expect(Number(s.averageRating)).toBe(4.33);

    // Corrupt the stored summary, then rebuild everything from the review records.
    await h.client.ratingSummary.update({ where: { shopifyProductId: P }, data: { publishedReviewCount: 1, ratingSum: 1, oneStarCount: 1, fourStarCount: 0, fiveStarCount: 0, averageRating: 1 } });
    expect(await rebuildAllRatingSummaries()).toBe(1);
    const again = await h.client.ratingSummary.findUniqueOrThrow({ where: { shopifyProductId: P } });
    expect(again.publishedReviewCount).toBe(3);
    expect(Number(again.averageRating)).toBe(4.33);
  });

  it("an inconsistent summary row is refused by the database", async () => {
    await expect(h.client.ratingSummary.create({ data: { shopifyProductId: P, publishedReviewCount: 2, ratingSum: 5, fiveStarCount: 1 } })).rejects.toThrow(/rating_summaries_consistent/);
  });
});
