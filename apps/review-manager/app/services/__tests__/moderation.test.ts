import { h, setupHarness } from "../../test/harness";
import { beforeEach, describe, expect, it } from "vitest";
import { moderate } from "../moderation.server";
import { dashboardMetrics, listReviews, parseFilters, periodStarts } from "../review-queries.server";

setupHarness();

const P1 = "gid://shopify/Product/500";
const P2 = "gid://shopify/Product/501";
const ADMIN = "shopify-user:42";
let n = 0;

async function review(data: Partial<{ product: string; rating: number; content: string; name: string; createdAt: Date }> = {}) {
  n++;
  const r = await h.client.review.create({
    data: {
      shopifyProductId: data.product ?? P1,
      shopifyOrderId: `gid://shopify/Order/${1000 + n}`,
      shopifyOrderLineItemId: `gid://shopify/LineItem/${n}`,
      customerNameDisplay: data.name ?? "Emily J.",
      rating: data.rating ?? 5,
      content: data.content ?? "Great",
      status: "PENDING",
      ...(data.createdAt ? { createdAt: data.createdAt } : {}),
    },
  });
  return r.id;
}

beforeEach(async () => {
  await h.client.product.createMany({
    data: [
      { shopifyProductId: P1, title: "Daily Mood Club Mug", handle: "mug", productStatus: "ACTIVE", lastSyncedAt: new Date() },
      { shopifyProductId: P2, title: "Pixel Playground Phone Case", handle: "case", productStatus: "ACTIVE", lastSyncedAt: new Date() },
    ],
  });
});

describe("moderation (spec 4.4)", () => {
  it("approve publishes, stamps the time and staff member, audits and updates the rating summary", async () => {
    const id = await review({ rating: 4 });
    const t = new Date("2026-12-19T10:00:00Z");
    expect(await moderate(id, "approve", ADMIN, undefined, t)).toEqual({ ok: true, status: "PUBLISHED" });
    const r = await h.client.review.findUniqueOrThrow({ where: { id }, include: { auditLogs: true } });
    expect(r).toMatchObject({ status: "PUBLISHED", publishedAt: t, moderatedBy: ADMIN, moderatedAt: t });
    expect(r.auditLogs).toEqual([expect.objectContaining({ actorType: "ADMIN", actorId: ADMIN, action: "approve", oldStatus: "PENDING", newStatus: "PUBLISHED" })]);
    expect(await h.client.ratingSummary.findUniqueOrThrow({ where: { shopifyProductId: P1 } })).toMatchObject({ publishedReviewCount: 1, fourStarCount: 1 });
  });

  it("reject keeps the review out of ratings and records the reason", async () => {
    const a = await review({ rating: 5 });
    const b = await review({ rating: 1 });
    await moderate(a, "approve", ADMIN);
    expect(await moderate(b, "reject", ADMIN, "  spam\nlink ")).toEqual({ ok: true, status: "REJECTED" });
    const log = await h.client.reviewAuditLog.findFirstOrThrow({ where: { reviewId: b } });
    expect(log).toMatchObject({ action: "reject", reason: "spam link" });
    const s = await h.client.ratingSummary.findUniqueOrThrow({ where: { shopifyProductId: P1 } });
    expect(s.publishedReviewCount).toBe(1);
    expect(Number(s.averageRating)).toBe(5);
  });

  it("hide removes from the summary and restore brings it back with the original publish time", async () => {
    const id = await review({ rating: 3 });
    const t = new Date("2026-12-01T00:00:00Z");
    await moderate(id, "approve", ADMIN, undefined, t);
    await moderate(id, "hide", ADMIN, "off-topic");
    expect(await h.client.ratingSummary.findUniqueOrThrow({ where: { shopifyProductId: P1 } })).toMatchObject({ publishedReviewCount: 0 });
    await moderate(id, "restore", ADMIN);
    const r = await h.client.review.findUniqueOrThrow({ where: { id } });
    expect(r).toMatchObject({ status: "PUBLISHED", publishedAt: t });
    expect(await h.client.ratingSummary.findUniqueOrThrow({ where: { shopifyProductId: P1 } })).toMatchObject({ publishedReviewCount: 1, threeStarCount: 1 });
    expect(await h.client.reviewAuditLog.count({ where: { reviewId: id } })).toBe(3);
  });

  it("refuses transitions that aren't allowed, unknown actions, missing staff identity and unknown reviews", async () => {
    const id = await review();
    expect(await moderate(id, "hide", ADMIN)).toMatchObject({ ok: false, error: "stale" });
    expect(await moderate(id, "restore", ADMIN)).toMatchObject({ ok: false, error: "stale" });
    expect(await moderate(id, "delete", ADMIN)).toMatchObject({ ok: false, error: "invalid_action" });
    expect(await moderate(id, "approve", null)).toMatchObject({ ok: false, error: "no_actor" });
    expect(await moderate("nope", "approve", ADMIN)).toMatchObject({ ok: false, error: "not_found" });
    await moderate(id, "reject", ADMIN);
    expect(await moderate(id, "approve", ADMIN)).toMatchObject({ ok: false, error: "stale" });
    expect(await h.client.reviewAuditLog.count({ where: { reviewId: id } })).toBe(1);
  });

  it("two admins approving and rejecting at the same time: exactly one wins", async () => {
    const id = await review();
    const rs = await Promise.all([moderate(id, "approve", ADMIN), moderate(id, "reject", "shopify-user:7")]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await h.client.reviewAuditLog.count({ where: { reviewId: id } })).toBe(1);
  });
});

describe("dashboard and list (spec 4.1, 4.2)", () => {
  it("counts from the records; average only from published; no fake zero", async () => {
    const now = new Date("2026-12-19T12:00:00Z");
    expect((await dashboardMetrics(now, "UTC")).average).toBeNull();
    const a = await review({ rating: 5, createdAt: new Date("2026-12-19T08:00:00Z") });
    const b = await review({ rating: 2, createdAt: new Date("2026-12-02T08:00:00Z") });
    await review({ rating: 1, createdAt: new Date("2026-11-30T08:00:00Z") });
    await moderate(a, "approve", ADMIN);
    await moderate(b, "approve", ADMIN);
    expect(await dashboardMetrics(now, "UTC")).toMatchObject({ total: 3, published: 2, pending: 1, average: 3.5, today: 1, thisMonth: 2 });
  });

  it("today and this month follow the store's time zone", () => {
    const now = new Date("2026-12-19T02:00:00Z"); // 09:00 on the 19th in Ho Chi Minh City, 18:00 on the 18th in Los Angeles
    expect(periodStarts(now, "Asia/Ho_Chi_Minh").day.toISOString()).toBe("2026-12-18T17:00:00.000Z");
    expect(periodStarts(now, "America/Los_Angeles").day.toISOString()).toBe("2026-12-18T08:00:00.000Z");
    expect(periodStarts(now, "America/Los_Angeles").month.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect(periodStarts(now, "Not/AZone").timeZone).toBe("UTC");
  });

  it("filters by status, rating, product, date and searches text, name, product title and order number", async () => {
    const mug = await review({ product: P1, rating: 5, content: "Love the navy", name: "Emily J.", createdAt: new Date("2026-12-10T10:00:00Z") });
    await review({ product: P2, rating: 2, content: "Scratched", name: "Ayumu H.", createdAt: new Date("2026-12-15T10:00:00Z") });
    await moderate(mug, "approve", ADMIN);
    const { shopifyOrderId } = await h.client.review.findUniqueOrThrow({ where: { id: mug } });
    await h.client.order.create({ data: { shopifyOrderId, shopifyOrderName: "#1001", financialStatus: "PAID", lastSyncedAt: new Date() } });
    const q = async (qs: string) => (await listReviews(parseFilters(new URL(`http://x/?${qs}`)))).reviews.map((r) => r.excerpt);
    expect(await q("status=published")).toEqual(["Love the navy"]);
    expect(await q("rating=2")).toEqual(["Scratched"]);
    expect(await q(`product=${encodeURIComponent(P2)}`)).toEqual(["Scratched"]);
    expect(await q("from=2026-12-12&to=2026-12-31")).toEqual(["Scratched"]);
    expect(await q("to=2026-12-10")).toEqual(["Love the navy"]);
    expect(await q("q=NAVY")).toEqual(["Love the navy"]);
    expect(await q("q=ayumu")).toEqual(["Scratched"]);
    expect(await q("q=phone case")).toEqual(["Scratched"]);
    expect(await q("q=1001")).toEqual(["Love the navy"]);
    expect(await q("rating=9&status=bogus&product=evil&from=yesterday")).toHaveLength(2);
  });
});
