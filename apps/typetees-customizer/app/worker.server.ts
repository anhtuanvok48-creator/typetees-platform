// In-process background worker. Starts with the app server (entry.server.tsx)
// unless WORKER_ENABLED=false (e.g. to run a dedicated worker instance instead).

import db from "./db.server";
import { claimNext, completeJob, enqueue, failJob } from "./models/jobs.server";
import { deleteOrphanUploads, deleteStaleDrafts } from "./models/files.server";
import { renderDesignJob } from "./services/render-job.server";
import { renderMockupJob } from "./models/studio-mockups.server";
import { applyArtworkJob } from "./models/studio-apply-job.server";
import { syncOrderMetafield } from "./services/order-metafield.server";
import { log } from "./services/logger.server";
import { prewarmLiveKits } from "./models/studio-live-mockups.server";

/** Drafts (designs never ordered) are deleted after this many days without changes. */
export const DRAFT_RETENTION_DAYS = Number(process.env.DRAFT_RETENTION_DAYS || 90);

type Handler = (shop: string, payload: Record<string, unknown>) => Promise<void>;

export const handlers: Record<string, Handler> = {
  async render_design(shop, payload) {
    const designId = String(payload.designId ?? "");
    await renderDesignJob(shop, designId, {
      afterRender: async (id) => {
        const design = await db.design.findUnique({ where: { id }, select: { orderId: true } });
        if (design?.orderId) await syncOrderMetafield(shop, design.orderId);
      },
    });
  },
  // Typetees Studio presentation mockups (never print files).
  async render_mockup(shop, payload) {
    await renderMockupJob(shop, payload);
  },
  // Milestone 6: apply an artwork version to a Shopify product (dev store only).
  async apply_artwork(shop, payload) {
    await applyArtworkJob(shop, payload);
  },
  async sync_order_metafield(shop, payload) {
    const orderId = String(payload.orderId ?? "");
    if (orderId) await syncOrderMetafield(shop, orderId);
  },
  async cleanup_uploads() {
    const removed = await deleteOrphanUploads(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
    if (removed) log.info("cleanup.orphan_uploads", { removed });
    const drafts = await deleteStaleDrafts(new Date(Date.now() - DRAFT_RETENTION_DAYS * 24 * 60 * 60 * 1000));
    if (drafts) log.info("cleanup.stale_drafts", { removed: drafts });
  },
};

/** Runs due jobs until none are left. Returns how many ran. */
export async function runDueJobs(limit = 20) {
  let ran = 0;
  while (ran < limit) {
    const job = await claimNext();
    if (!job) break;
    ran++;
    const handler = handlers[job.type];
    try {
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      await handler(job.shop, JSON.parse(job.payload));
      await completeJob(job.id);
    } catch (err) {
      const final = await failJob(job, err);
      log[final ? "error" : "warn"]("job.failed", { jobId: job.id, type: job.type, shop: job.shop, attempt: job.attempts, final, err });
    }
  }
  return ran;
}

declare global {
  // eslint-disable-next-line no-var
  var typeteesWorker: { timer: NodeJS.Timeout; cleanup: NodeJS.Timeout } | undefined;
}

export function startWorker(intervalMs = 2000, opts: { keepAlive?: boolean } = {}) {
  if (globalThis.typeteesWorker || process.env.WORKER_ENABLED === "false" || process.env.NODE_ENV === "test") return;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueJobs();
    } catch (err) {
      log.error("worker.loop_error", { err });
    } finally {
      busy = false;
    }
  }, intervalMs);
  const cleanup = setInterval(() => {
    enqueue("cleanup_uploads", "*", {}, { dedupeKey: `cleanup:${new Date().toISOString().slice(0, 13)}` }).catch((err) =>
      log.error("worker.cleanup_enqueue_failed", { err }),
    );
  }, 60 * 60 * 1000);
  if (!opts.keepAlive) {
    // Inside the web server the timers mustn't keep the process alive on shutdown.
    timer.unref();
    cleanup.unref();
  }
  globalThis.typeteesWorker = { timer, cleanup };
  log.info("worker.started", { intervalMs });
  // Storefront realistic previews: build the kits now rather than on the first shopper's visit.
  if (process.env.LIVE_KIT_PREWARM !== "false") {
    const warm = setTimeout(() => {
      const started = performance.now();
      prewarmLiveKits()
        .then((ready) => log.info("studio.live_kit_prewarm", { ready, ms: Math.round(performance.now() - started) }))
        .catch((err) => log.error("studio.live_kit_prewarm_failed", { err }));
    }, 2000);
    if (!opts.keepAlive) warm.unref();
  }
}
