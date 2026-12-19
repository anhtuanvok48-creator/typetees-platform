// Read side of the admin (spec 4.1–4.3). All numbers come from the review records.

import type { Prisma, ReviewStatus } from "@prisma/client";
import db from "../db.server";

export const PAGE_SIZE = 25;
const STATUSES: ReviewStatus[] = ["PENDING", "PUBLISHED", "REJECTED", "HIDDEN"];

/** Start of "today" and "this month" in the shop's time zone, as UTC instants. */
export function periodStarts(now: Date, timeZone: string) {
  let tz = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const localAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = localAsUtc - Math.floor(now.getTime() / 1000) * 1000; // local - utc
  const day = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset);
  const month = new Date(Date.UTC(+parts.year, +parts.month - 1, 1) - offset);
  return { day, month, timeZone: tz };
}

export async function dashboardMetrics(now: Date, timeZone: string) {
  const { day, month, timeZone: tz } = periodStarts(now, timeZone);
  const [total, published, pending, avg, today, thisMonth] = await Promise.all([
    db.review.count(),
    db.review.count({ where: { status: "PUBLISHED" } }),
    db.review.count({ where: { status: "PENDING" } }),
    db.review.aggregate({ where: { status: "PUBLISHED" }, _avg: { rating: true } }),
    db.review.count({ where: { createdAt: { gte: day } } }),
    db.review.count({ where: { createdAt: { gte: month } } }),
  ]);
  const average = avg._avg.rating === null ? null : Math.round(avg._avg.rating * 100) / 100;
  return { total, published, pending, average, today, thisMonth, timeZone: tz };
}

export interface ReviewFilters {
  q: string;
  status: ReviewStatus | "";
  rating: number | null;
  productId: string;
  from: string; // yyyy-mm-dd
  to: string;
  page: number;
}

export function parseFilters(url: URL): ReviewFilters {
  const g = (k: string) => (url.searchParams.get(k) ?? "").trim();
  const status = g("status").toUpperCase();
  const rating = Number(g("rating"));
  const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  return {
    q: g("q").slice(0, 100),
    status: (STATUSES as string[]).includes(status) ? (status as ReviewStatus) : "",
    rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    productId: /^gid:\/\/shopify\/Product\/\d+$/.test(g("product")) ? g("product") : "",
    from: date(g("from")),
    to: date(g("to")),
    page: Math.max(1, Math.min(1000, Number.parseInt(g("page"), 10) || 1)),
  };
}

export async function listReviews(f: ReviewFilters) {
  const and: Prisma.ReviewWhereInput[] = [];
  if (f.status) and.push({ status: f.status });
  if (f.rating) and.push({ rating: f.rating });
  if (f.productId) and.push({ shopifyProductId: f.productId });
  if (f.from) and.push({ createdAt: { gte: new Date(`${f.from}T00:00:00Z`) } });
  if (f.to) and.push({ createdAt: { lt: new Date(new Date(`${f.to}T00:00:00Z`).getTime() + 86_400_000) } });
  if (f.q) {
    // Search text, name, product title and order number (spec 4.2).
    const products = await db.product.findMany({ where: { title: { contains: f.q, mode: "insensitive" } }, select: { shopifyProductId: true }, take: 200 });
    const orderName = f.q.replace(/^#?/, "#");
    const orders = await db.order.findMany({ where: { shopifyOrderName: orderName }, select: { shopifyOrderId: true }, take: 20 });
    and.push({
      OR: [
        { content: { contains: f.q, mode: "insensitive" } },
        { customerNameDisplay: { contains: f.q, mode: "insensitive" } },
        { shopifyProductId: { in: products.map((p) => p.shopifyProductId) } },
        { shopifyOrderId: { in: orders.map((o) => o.shopifyOrderId) } },
      ],
    });
  }
  const where: Prisma.ReviewWhereInput = and.length ? { AND: and } : {};
  const [total, rows] = await Promise.all([
    db.review.count({ where }),
    db.review.findMany({ where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);
  const [products, orders] = await Promise.all([
    db.product.findMany({ where: { shopifyProductId: { in: [...new Set(rows.map((r) => r.shopifyProductId))] } } }),
    db.order.findMany({ where: { shopifyOrderId: { in: [...new Set(rows.map((r) => r.shopifyOrderId))] } }, select: { shopifyOrderId: true, shopifyOrderName: true } }),
  ]);
  const productById = new Map(products.map((p) => [p.shopifyProductId, p]));
  const orderById = new Map(orders.map((o) => [o.shopifyOrderId, o.shopifyOrderName]));
  return {
    total,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    reviews: rows.map((r) => ({
      id: r.id,
      productTitle: productById.get(r.shopifyProductId)?.title ?? "Unknown product",
      orderName: orderById.get(r.shopifyOrderId) ?? null,
      name: r.customerNameDisplay,
      rating: r.rating,
      excerpt: r.content.length > 140 ? `${r.content.slice(0, 140)}…` : r.content,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function productOptions() {
  const ids = await db.review.findMany({ distinct: ["shopifyProductId"], select: { shopifyProductId: true } });
  const products = await db.product.findMany({ where: { shopifyProductId: { in: ids.map((i) => i.shopifyProductId) } }, select: { shopifyProductId: true, title: true }, orderBy: { title: "asc" } });
  return products.map((p) => ({ id: p.shopifyProductId, title: p.title }));
}

export async function reviewDetail(id: string) {
  const r = await db.review.findUnique({ where: { id }, include: { auditLogs: { orderBy: { createdAt: "asc" } }, customer: { select: { emailEncrypted: true } } } });
  if (!r) return null;
  const [product, order] = await Promise.all([
    db.product.findUnique({ where: { shopifyProductId: r.shopifyProductId } }),
    db.order.findUnique({ where: { shopifyOrderId: r.shopifyOrderId }, select: { shopifyOrderName: true } }),
  ]);
  return {
    id: r.id,
    name: r.customerNameDisplay,
    hasEmail: Boolean(r.customer?.emailEncrypted),
    product: { id: r.shopifyProductId, numericId: r.shopifyProductId.split("/").pop() ?? "", title: product?.title ?? "Unknown product", imageUrl: product?.imageUrl ?? null, deleted: product?.productStatus === "DELETED" },
    order: { id: r.shopifyOrderId, numericId: r.shopifyOrderId.split("/").pop() ?? "", name: order?.shopifyOrderName ?? null },
    rating: r.rating,
    content: r.content,
    verifiedPurchase: r.verifiedPurchase,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    publishedAt: r.publishedAt?.toISOString() ?? null,
    history: r.auditLogs.map((a) => ({ id: a.id, at: a.createdAt.toISOString(), actorType: a.actorType, actorId: a.actorId, action: a.action, oldStatus: a.oldStatus, newStatus: a.newStatus, reason: a.reason })),
  };
}
