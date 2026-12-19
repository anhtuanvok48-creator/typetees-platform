// Fixed-window counters for the public storefront endpoints (spec 3.5, 9.1).
// Keys are HMACs of the input, so the table never holds an order number, email or IP.

import { createHmac } from "node:crypto";
import db from "../db.server";

export function limitKey(kind: string, ...parts: string[]) {
  const secret = process.env.EMAIL_HASH_SECRET ?? "";
  return `${kind}:${createHmac("sha256", secret).update(`rl:${kind}:${parts.join("\u0000")}`).digest("hex").slice(0, 40)}`;
}

/**
 * Counts one hit and says whether it is within `max` per `windowMs`.
 * Atomic in PostgreSQL: the window resets when it has passed.
 */
export async function hit(key: string, max: number, windowMs: number, now = new Date()): Promise<boolean> {
  const cutoff = new Date(now.getTime() - windowMs);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "rate_limits" ("key", "window_start", "count") VALUES (${key}, ${now}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "rate_limits"."window_start" < ${cutoff} THEN 1 ELSE "rate_limits"."count" + 1 END,
      "window_start" = CASE WHEN "rate_limits"."window_start" < ${cutoff} THEN ${now} ELSE "rate_limits"."window_start" END
    RETURNING "count"`;
  return (rows[0]?.count ?? 1) <= max;
}

export async function pruneRateLimits(now = new Date()) {
  await db.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 25 * 60 * 60 * 1000) } } });
}
