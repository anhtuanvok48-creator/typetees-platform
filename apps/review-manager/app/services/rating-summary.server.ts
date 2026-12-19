// Rating summaries (spec 2.5, 5.2, 7.2): computed only from PUBLISHED reviews,
// always rebuildable from the review records.

import type { Prisma, PrismaClient } from "@prisma/client";
import db from "../db.server";

type Tx = Prisma.TransactionClient | PrismaClient;

export interface Distribution {
  count: number;
  sum: number;
  stars: [number, number, number, number, number]; // index 0 = 1 star
}

export function summarize(ratings: number[]): Distribution {
  const stars: Distribution["stars"] = [0, 0, 0, 0, 0];
  let sum = 0;
  for (const r of ratings) {
    if (!Number.isInteger(r) || r < 1 || r > 5) throw new Error(`invalid rating ${r}`);
    stars[r - 1]++;
    sum += r;
  }
  return { count: ratings.length, sum, stars };
}

/** Average rounded to 2 decimals; null when there are no published reviews (never a fake 0). */
export function average(d: Distribution): number | null {
  return d.count === 0 ? null : Math.round((d.sum / d.count) * 100) / 100;
}

/** Recomputes one product's summary from its published reviews. Call inside the moderation transaction. */
export async function rebuildRatingSummary(productGid: string, tx: Tx = db) {
  const rows = await tx.review.groupBy({ by: ["rating"], where: { shopifyProductId: productGid, status: "PUBLISHED" }, _count: { _all: true } });
  const ratings = rows.flatMap((r) => Array<number>(r._count._all).fill(r.rating));
  const d = summarize(ratings);
  const data = {
    publishedReviewCount: d.count,
    ratingSum: d.sum,
    averageRating: average(d) ?? 0,
    oneStarCount: d.stars[0],
    twoStarCount: d.stars[1],
    threeStarCount: d.stars[2],
    fourStarCount: d.stars[3],
    fiveStarCount: d.stars[4],
  };
  return tx.ratingSummary.upsert({ where: { shopifyProductId: productGid }, create: { shopifyProductId: productGid, ...data }, update: data });
}

/** Rebuilds every product that has a summary or any review (spec M6: "rating summaries can be rebuilt"). */
export async function rebuildAllRatingSummaries() {
  const products = new Set<string>();
  for (const r of await db.review.findMany({ distinct: ["shopifyProductId"], select: { shopifyProductId: true } })) products.add(r.shopifyProductId);
  for (const s of await db.ratingSummary.findMany({ select: { shopifyProductId: true } })) products.add(s.shopifyProductId);
  for (const p of products) await db.$transaction((tx) => rebuildRatingSummary(p, tx));
  return products.size;
}
