// Background worker: claims jobs from the jobs table one at a time.
// Runs inside the web process when WORKER_ENABLED=true (dev, small deployments),
// or as its own process (npm run worker).

import { claimNextJob, completeJob, failJob } from "./models/jobs.server";
import { onJobDead, PermanentJobError, runJob } from "./services/jobs-handlers.server";
import db from "./db.server";
import { log } from "./services/logger.server";

let started = false;

/** Runs one job if any is due. Returns true when a job was run. */
export async function runOnce(now = new Date()): Promise<boolean> {
  const job = await claimNextJob(now);
  if (!job) return false;
  try {
    await runJob(job);
    await completeJob(job.id);
    log.info("job.done", { id: job.id, type: job.type });
  } catch (err) {
    const permanent = err instanceof PermanentJobError;
    await failJob(job.id, err, { permanent, now });
    const after = await db.job.findUnique({ where: { id: job.id } });
    if (after?.status === "dead") await onJobDead(job, after.lastError ?? "");
    log.warn("job.failed", { id: job.id, type: job.type, permanent, err });
  }
  return true;
}

export function startWorker(intervalMs = 1000) {
  if (started || process.env.WORKER_ENABLED !== "true" || process.env.NODE_ENV === "test") return;
  started = true;
  const tick = async () => {
    try {
      while (await runOnce()) {
        /* drain */
      }
    } catch (err) {
      log.error("worker.tick_failed", { err });
    }
    setTimeout(tick, intervalMs);
  };
  void tick();
  log.info("worker.started", {});
}
