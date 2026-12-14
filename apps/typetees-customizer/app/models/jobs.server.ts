// A small durable job queue on the app database. Good for one or a few app
// instances; claims are atomic (conditional update), failed jobs retry with
// exponential backoff, and stuck "running" jobs are released after a timeout.

import type { Job } from "@prisma/client";
import db from "../db.server";

export type JobType = "render_design" | "cleanup_uploads" | "sync_order_metafield" | "render_mockup" | "apply_artwork";

export const LOCK_TIMEOUT_MS = 10 * 60 * 1000;

export async function enqueue(
  type: JobType,
  shop: string,
  payload: Record<string, unknown>,
  opts: { dedupeKey?: string; runAt?: Date; maxAttempts?: number } = {},
) {
  if (opts.dedupeKey) {
    const existing = await db.job.findUnique({ where: { dedupeKey: opts.dedupeKey } });
    if (existing) {
      // Re-queue a finished or failed job with the same key (e.g. "regenerate").
      if (existing.status === "done" || existing.status === "failed") {
        return db.job.update({
          where: { id: existing.id },
          data: { status: "queued", attempts: 0, runAt: opts.runAt ?? new Date(), lastError: null, lockedAt: null, payload: JSON.stringify(payload) },
        });
      }
      return existing;
    }
  }
  return db.job.create({
    data: {
      type,
      shop,
      payload: JSON.stringify(payload),
      dedupeKey: opts.dedupeKey ?? null,
      runAt: opts.runAt ?? new Date(),
      maxAttempts: opts.maxAttempts ?? 5,
    },
  });
}

/** Atomically claims the next due job, or returns null. */
export async function claimNext(now = new Date()): Promise<Job | null> {
  // Release jobs whose worker died mid-run.
  await db.job.updateMany({
    where: { status: "running", lockedAt: { lt: new Date(now.getTime() - LOCK_TIMEOUT_MS) } },
    data: { status: "queued", lockedAt: null },
  });

  for (let i = 0; i < 5; i++) {
    const candidate = await db.job.findFirst({
      where: { status: "queued", runAt: { lte: now } },
      orderBy: { runAt: "asc" },
    });
    if (!candidate) return null;
    const { count } = await db.job.updateMany({
      where: { id: candidate.id, status: "queued" },
      data: { status: "running", lockedAt: now, attempts: { increment: 1 } },
    });
    if (count === 1) return db.job.findUnique({ where: { id: candidate.id } });
  }
  return null;
}

export async function completeJob(id: string) {
  await db.job.update({ where: { id }, data: { status: "done", lockedAt: null, lastError: null } });
}

export function backoffMs(attempts: number) {
  return Math.min(60 * 60 * 1000, 2 ** attempts * 15 * 1000);
}

export async function failJob(job: Job, error: unknown, now = new Date()) {
  const message = error instanceof Error ? error.message : String(error);
  const final = job.attempts >= job.maxAttempts;
  await db.job.update({
    where: { id: job.id },
    data: {
      status: final ? "failed" : "queued",
      lockedAt: null,
      lastError: message.slice(0, 2000),
      runAt: final ? job.runAt : new Date(now.getTime() + backoffMs(job.attempts)),
    },
  });
  return final;
}

export async function jobStats(shop?: string) {
  const rows = await db.job.groupBy({ by: ["status"], _count: true, where: shop ? { shop } : {} });
  return Object.fromEntries(rows.map((r) => [r.status, r._count])) as Record<string, number>;
}

export async function deleteJobsForShop(shop: string) {
  await db.job.deleteMany({ where: { shop } });
}
