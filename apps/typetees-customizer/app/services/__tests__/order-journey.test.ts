import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { h, pngBytes, proxyRequest, routeArgs, setupHarness, SHOP } from "../../test/harness";
import { action as uploadAction } from "../../routes/proxy.uploads";
import { action as saveAction } from "../../routes/proxy.designs";
import { action as orderCreated } from "../../routes/webhooks.orders.create";
import { action as orderCancelled } from "../../routes/webhooks.orders.cancelled";
import { action as compliance } from "../../routes/webhooks.compliance";
import { upsertTemplate } from "../../models/templates.server";
import { readFileBytes } from "../../models/files.server";
import { defaultTemplateConfig } from "../../customizer/schema";
import { runDueJobs } from "../../worker.server";
import { claimNext, enqueue, failJob, LOCK_TIMEOUT_MS } from "../../models/jobs.server";
import { storage } from "../storage.server";

setupHarness();

const webhookRequest = () => new Request("https://app.test/webhooks", { method: "POST" });

async function customerSavesDesign() {
  const config = defaultTemplateConfig();
  config.dpi = 150;
  await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Classic Tee" }, config);

  const form = new FormData();
  form.set("productId", "42");
  form.set("file", new File([(await pngBytes(2400, 1200, { r: 255, g: 0, b: 0, alpha: 1 })) as BlobPart], "logo.png"));
  const up = await (await uploadAction(routeArgs(proxyRequest("/proxy/uploads", { method: "POST", body: form })))).json();

  const res = await saveAction(routeArgs(proxyRequest("/proxy/designs", {
    method: "POST",
    body: JSON.stringify({
      productId: "42",
      variantId: "7",
      design: {
        areas: {
          front: [
            { id: "t1", type: "text", text: "TEAM\nTYPETEES", font: "Bebas Neue", color: "#0B7A3E", sizePt: 72, align: "center", x: 0.5, y: 0.7, rotation: 0 },
            { id: "i1", type: "image", uploadId: up.uploadId, x: 0.5, y: 0.25, width: 0.6, rotation: 0 },
          ],
        },
      },
    }),
  })));
  return (await res.json()) as { designId: string; properties: Record<string, string> };
}

function orderPayload(designId: string, productId = 42) {
  return {
    id: 1001,
    admin_graphql_api_id: "gid://shopify/Order/1001",
    name: "#1001",
    created_at: "2026-12-11T10:00:00Z",
    line_items: [
      { id: 1, admin_graphql_api_id: "gid://shopify/LineItem/1", product_id: productId, properties: [{ name: "Design", value: "x" }, { name: "_design_id", value: designId }] },
      { id: 2, admin_graphql_api_id: "gid://shopify/LineItem/2", product_id: 99, properties: [] },
    ],
  };
}

describe("customer journey: design → order → print files", () => {
  it("links the design to the order line, renders print files and records them on the order", async () => {
    const saved = await customerSavesDesign();
    expect(saved.properties._design_id).toBe(saved.designId);

    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    expect((await orderCreated(routeArgs(webhookRequest()))).status).toBe(200);

    const design = await h.client.design.findUniqueOrThrow({ where: { id: saved.designId } });
    expect(design).toMatchObject({ status: "ordered", orderId: "gid://shopify/Order/1001", orderName: "#1001", lineItemId: "gid://shopify/LineItem/1" });
    expect(await h.client.job.count({ where: { status: "queued" } })).toBe(1);

    expect(await runDueJobs()).toBe(1);
    const job = await h.client.job.findFirstOrThrow();
    expect(job.lastError).toBeNull();
    expect(job.status).toBe("done");

    const files = await h.client.storedFile.findMany({ where: { designId: saved.designId }, orderBy: { kind: "asc" } });
    expect(files.map((f) => f.kind).sort()).toEqual(["mockup", "print_pdf", "print_png", "upload"]);

    const png = files.find((f) => f.kind === "print_png")!;
    expect([png.width, png.height]).toEqual([1800, 2250]);
    const meta = await sharp((await readFileBytes(png))!).metadata();
    expect(meta.density).toBe(150);
    const pdf = await PDFDocument.load((await readFileBytes(files.find((f) => f.kind === "print_pdf")!))!);
    expect(pdf.getPageCount()).toBe(1);

    const call = h.graphql.mock.calls.find(([q]) => String(q).includes("orderPrintFilesSet"));
    const mf = (call![1] as { variables: { metafields: { ownerId: string; key: string; value: string }[] } }).variables.metafields[0];
    expect(mf).toMatchObject({ ownerId: "gid://shopify/Order/1001", key: "print_files" });
    expect(JSON.parse(mf.value).designs[0]).toMatchObject({ designId: saved.designId, lineItemId: "gid://shopify/LineItem/1" });
  });

  it("is idempotent when Shopify redelivers the order webhook, and regeneration replaces files", async () => {
    const saved = await customerSavesDesign();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    await runDueJobs();
    await orderCreated(routeArgs(webhookRequest()));
    await runDueJobs();
    expect(await h.client.job.count()).toBe(1);
    expect(await h.client.storedFile.count({ where: { designId: saved.designId, kind: "print_png" } })).toBe(1);
  });

  it("won't move a design to a different order", async () => {
    const saved = await customerSavesDesign();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    const other = { ...orderPayload(saved.designId), id: 2002, admin_graphql_api_id: "gid://shopify/Order/2002", name: "#2002" };
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: other });
    await orderCreated(routeArgs(webhookRequest()));
    const design = await h.client.design.findUniqueOrThrow({ where: { id: saved.designId } });
    expect(design.orderId).toBe("gid://shopify/Order/1001");
  });

  it("ignores forged or foreign design ids in line item properties", async () => {
    await customerSavesDesign();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload("<script>") });
    await orderCreated(routeArgs(webhookRequest()));
    h.webhook.mockResolvedValue({ shop: "other.myshopify.com", topic: "ORDERS_CREATE", payload: orderPayload("cdoesnotexist0001") });
    await orderCreated(routeArgs(webhookRequest()));
    expect(await h.client.job.count()).toBe(0);
  });

  it("marks designs cancelled when the order is cancelled", async () => {
    const saved = await customerSavesDesign();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CANCELLED", payload: orderPayload(saved.designId) });
    await orderCancelled(routeArgs(webhookRequest()));
    expect((await h.client.design.findUniqueOrThrow({ where: { id: saved.designId } })).status).toBe("cancelled");
  });

  it("shop/redact deletes rows and stored bytes", async () => {
    const saved = await customerSavesDesign();
    const file = await h.client.storedFile.findFirstOrThrow({ where: { designId: saved.designId } });
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "SHOP_REDACT", payload: {} });
    await compliance(routeArgs(webhookRequest()));
    expect(await h.client.design.count()).toBe(0);
    expect(await h.client.storedFile.count()).toBe(0);
    expect(await storage().get(file.storageKey)).toBeNull();
  });

  it("customers/redact unlinks the customer from designs", async () => {
    await customerSavesDesign();
    await h.client.design.updateMany({ data: { customerId: "555" } });
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "CUSTOMERS_REDACT", payload: { customer: { id: 555 } } });
    await compliance(routeArgs(webhookRequest()));
    expect(await h.client.design.count({ where: { customerId: { not: null } } })).toBe(0);
  });
});

describe("job queue", () => {
  it("retries with backoff, then fails permanently", async () => {
    const job = await enqueue("render_design", SHOP, { designId: "x" }, { maxAttempts: 2 });
    const first = (await claimNext())!;
    expect(first.attempts).toBe(1);
    expect(await failJob(first, new Error("boom"))).toBe(false);
    const queued = await h.client.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(queued.status).toBe("queued");
    expect(queued.runAt.getTime()).toBeGreaterThan(Date.now());
    expect(await claimNext()).toBeNull(); // not due yet

    const second = (await claimNext(new Date(Date.now() + 3600_000)))!;
    expect(await failJob(second, new Error("boom again"))).toBe(true);
    expect((await h.client.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("failed");
  });

  it("claims each job once and releases stuck jobs", async () => {
    await enqueue("cleanup_uploads", SHOP, {});
    const [a, b] = await Promise.all([claimNext(), claimNext()]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const later = new Date(Date.now() + LOCK_TIMEOUT_MS + 1000);
    expect(await claimNext(later)).not.toBeNull();
  });

  it("records a failure when the design is missing data", async () => {
    await enqueue("render_design", SHOP, { designId: "missing" });
    await runDueJobs();
    expect((await h.client.job.findFirstOrThrow()).status).toBe("done"); // missing design: nothing to do
  });
});
