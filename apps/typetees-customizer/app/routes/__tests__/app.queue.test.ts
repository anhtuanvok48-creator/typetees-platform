import { describe, expect, it } from "vitest";
import { h, routeArgs, setupHarness, SHOP } from "../../test/harness";
import { action, loader } from "../app.queue";
import { upsertTemplate } from "../../models/templates.server";
import { defaultTemplateConfig } from "../../customizer/schema";

setupHarness();

async function seedDesign(orderName: string) {
  const template = await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Classic Tee" }, defaultTemplateConfig());
  return h.client.design.create({
    data: {
      shop: SHOP,
      templateId: template.id,
      productId: "gid://shopify/Product/42",
      document: JSON.stringify({ version: 1, areas: {} }),
      accessToken: `t-${Math.random()}`,
      status: "ordered",
      orderName,
    },
  });
}

async function job(shop: string, status: string, data: { designId?: string; dedupeKey?: string | null; type?: string } = {}) {
  return h.client.job.create({
    data: {
      shop,
      type: data.type ?? "render_design",
      payload: JSON.stringify(data.designId ? { designId: data.designId } : {}),
      status,
      attempts: status === "failed" ? 5 : 1,
      lastError: status === "failed" ? "boom" : null,
      dedupeKey: data.dedupeKey === undefined ? `k-${Math.random()}` : data.dedupeKey,
    },
  });
}

const get = (path: string) => new Request(`https://app.test${path}`);
const retry = (jobId: string) => {
  const body = new FormData();
  body.set("intent", "retry");
  body.set("jobId", jobId);
  return new Request("https://app.test/app/queue", { method: "POST", body });
};

describe("admin print queue", () => {
  it("lists in-progress jobs by default with their design, scoped to the shop", async () => {
    const design = await seedDesign("#1001");
    await job(SHOP, "queued", { designId: design.id });
    await job(SHOP, "running");
    await job(SHOP, "done");
    await job(SHOP, "failed");
    await job("other.myshopify.com", "queued");

    const res = await loader(routeArgs(get("/app/queue")));
    expect(res.filter).toBe("active");
    expect(res.jobs).toHaveLength(2);
    expect(res.stats).toEqual({ queued: 1, running: 1, done: 1, failed: 1 });
    const queued = res.jobs.find((j) => j.status === "queued")!;
    expect(queued.design).toMatchObject({ orderName: "#1001", product: "Classic Tee" });
    expect(queued.typeLabel).toBe("Print files");

    const failed = await loader(routeArgs(get("/app/queue?status=failed")));
    expect(failed.jobs).toHaveLength(1);
    expect(failed.jobs[0]).toMatchObject({ retryable: true, lastError: "boom" });

    // Unknown filters fall back to the default instead of erroring.
    expect((await loader(routeArgs(get("/app/queue?status=nope")))).filter).toBe("active");
  });

  it("retries a failed job by re-queueing it, and refuses anything else", async () => {
    const failed = await job(SHOP, "failed", { dedupeKey: "render:abc" });
    const done = await job(SHOP, "done");
    const foreign = await job("other.myshopify.com", "failed");
    const noKey = await job(SHOP, "failed", { dedupeKey: null });

    expect(await action(routeArgs(retry(failed.id)))).toEqual({ ok: true, message: "Job queued again" });
    const after = await h.client.job.findUniqueOrThrow({ where: { id: failed.id } });
    expect(after).toMatchObject({ status: "queued", attempts: 0, lastError: null });

    expect((await action(routeArgs(retry(done.id)))).ok).toBe(false);
    expect((await action(routeArgs(retry(foreign.id)))).message).toBe("Job not found");
    expect((await action(routeArgs(retry(noKey.id)))).ok).toBe(false);
    expect((await h.client.job.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe("failed");
  });
});
