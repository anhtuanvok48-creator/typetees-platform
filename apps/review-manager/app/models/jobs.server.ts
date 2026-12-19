// Durable job queue in PostgreSQL (same design as the Customizer app's Job table):
// atomic claim with FOR UPDATE SKIP LOCKED, exponential backoff, dead status after
// max attempts, stuck jobs released after the lock timeout, dedupe keys.

import type { Prisma } from "@prisma/client";
import db from "../db.server";

export type JobType = "sync_order" | "sync_product" | "process_webhook" | "rebuild_rating_summary" | "backfill_products" | "send_email";

export const LOCK_TIMEOUT_MS = 10 * 60 * 1000;
const BASE_BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 60 * 60 * 1000;

export function backoffMs(attempts: number) {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

/**
 * Queues a job. With a dedupe key, an existing queued job is left as is, and a
 * finished one (done/failed/dead) is queued again, so a new event always triggers
 * a fresh run but never two at once.
 */
export async function enqueue(type: JobType, shop: string, payload: Prisma.InputJsonValue, opts: { dedupeKey?: string; runAt?: Date; maxAttempts?: number } = {}) {
  const runAt = opts.runAt ?? new Date();
  if (!opts.dedupeKey) {
    return db.job.create({ data: { type, shop, payload, runAt, maxAttempts: opts.maxAttempts ?? 8 } });
  }
  const existing = await db.job.findUnique({ where: { dedupeKey: opts.dedupeKey } });
  if (!existing) {
    try {
      return await db.job.create({ data: { type, shop, payload, runAt, dedupeKey: opts.dedupeKey, maxAttempts: opts.maxAttempts ?? 8 } });
    } catch (err) {
      if ((err as { code?: string }).code !== "P2002") throw err; // lost a race: fall through
    }
  }
  return db.job.updateMany({
    where: { dedupeKey: opts.dedupeKey, status: { in: ["done", "failed", "dead"] } },
    data: { status: "queued", attempts: 0, runAt, payload, lastError: null, lockedAt: null },
  });
}

export async function claimNextJob(now = new Date()) {
  const staleBefore = new Date(now.getTime() - LOCK_TIMEOUT_MS);
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "jobs" SET "status" = 'running', "locked_at" = ${now}, "attempts" = "attempts" + 1, "updated_at" = ${now}
    WHERE "id" = (
      SELECT "id" FROM "jobs"
      WHERE ("status" IN ('queued', 'failed') AND "run_at" <= ${now})
         OR ("status" = 'running' AND "locked_at" < ${staleBefore})
      ORDER BY "run_at" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"`;
  return rows[0] ? db.job.findUnique({ where: { id: rows[0].id } }) : null;
}

export async function completeJob(id: string) {
  await db.job.update({ where: { id }, data: { status: "done", lockedAt: null, lastError: null } });
}

/** Permanent errors go straight to dead; others are retried with backoff until maxAttempts. */
export async function failJob(id: string, error: unknown, opts: { permanent?: boolean; now?: Date } = {}) {
  const job = await db.job.findUnique({ where: { id } });
  if (!job) return;
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  const dead = opts.permanent || job.attempts >= job.maxAttempts;
  const now = opts.now ?? new Date();
  await db.job.update({
    where: { id },
    data: { status: dead ? "dead" : "failed", lockedAt: null, lastError: message, runAt: dead ? job.runAt : new Date(now.getTime() + backoffMs(job.attempts)) },
  });
}
