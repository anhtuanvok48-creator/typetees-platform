import { describe, expect, it } from "vitest";
import { h, routeArgs, setupHarness, SHOP } from "../../test/harness";
import { loader as listLoader } from "../app.designs._index";
import { action as detailAction, loader as detailLoader } from "../app.designs.$id";
import { upsertTemplate } from "../../models/templates.server";
import { defaultTemplateConfig } from "../../customizer/schema";
import { verifyFileSignature } from "../../services/signing.server";

setupHarness();

const DOC = JSON.stringify({
  version: 1,
  areas: { front: [{ id: "t1", type: "text", text: "HELLO", font: "Inter", color: "#000000", sizePt: 40, align: "center", x: 0.5, y: 0.5, rotation: 0 }] },
});

let seq = 0;
async function design(shop: string, data: { status?: string; orderId?: string | null; orderName?: string | null; orderedAt?: Date | null } = {}) {
  const template = await upsertTemplate(shop, { id: "gid://shopify/Product/42", title: "Classic Tee" }, defaultTemplateConfig());
  seq += 1;
  return h.client.design.create({
    data: {
      shop,
      templateId: template.id,
      productId: "gid://shopify/Product/42",
      variantId: "gid://shopify/ProductVariant/7",
      document: DOC,
      summary: `Front: “HELLO” ${seq}`,
      accessToken: `token-${seq}-${Math.random()}`,
      status: data.status ?? "draft",
      orderId: data.orderId ?? null,
      orderName: data.orderName ?? null,
      orderedAt: data.orderedAt ?? null,
    },
  });
}

const get = (path: string) => new Request(`https://app.test${path}`);
const post = (intent: string) => {
  const body = new FormData();
  body.set("intent", intent);
  return new Request("https://app.test/app/designs/x", { method: "POST", body });
};

describe("admin designs list", () => {
  it("defaults to designs waiting to print, newest order first, scoped to the shop", async () => {
    await design(SHOP, { status: "ordered", orderId: "gid://shopify/Order/1", orderName: "#1001", orderedAt: new Date("2026-12-01") });
    await design(SHOP, { status: "ordered", orderId: "gid://shopify/Order/2", orderName: "#1002", orderedAt: new Date("2026-12-02") });
    await design(SHOP, { status: "printed", orderId: "gid://shopify/Order/3", orderName: "#1003", orderedAt: new Date("2026-12-03") });
    await design(SHOP);
    await design("other.myshopify.com", { status: "ordered", orderId: "gid://shopify/Order/9", orderName: "#9", orderedAt: new Date() });

    const res = await listLoader(routeArgs(get("/app/designs")));
    expect(res.filter).toBe("ordered");
    expect(res.total).toBe(2);
    expect(res.designs.map((d) => d.orderName)).toEqual(["#1002", "#1001"]);
    expect(res.designs[0]).toMatchObject({ product: "Classic Tee", filesReady: false });

    expect((await listLoader(routeArgs(get("/app/designs?status=printed")))).total).toBe(1);
    expect((await listLoader(routeArgs(get("/app/designs?status=draft")))).total).toBe(1);
    // Unknown filters fall back to the default instead of erroring.
    expect((await listLoader(routeArgs(get("/app/designs?status=bogus&page=-3")))).filter).toBe("ordered");
  });
});

describe("admin design detail", () => {
  it("shows layers and short-lived signed links to files", async () => {
    const d = await design(SHOP, { status: "ordered", orderId: "gid://shopify/Order/1", orderName: "#1001", orderedAt: new Date() });
    await h.client.storedFile.create({
      data: { shop: SHOP, kind: "print_png", storageKey: `${SHOP}/print/x-${d.id}.png`, mimeType: "image/png", bytes: 1000, width: 3600, height: 4500, sha256: "x", area: "front", designId: d.id },
    });
    const res = await detailLoader(routeArgs(get(`/app/designs/${d.id}`), { id: d.id }));
    expect(res.design).toMatchObject({ orderName: "#1001", status: "ordered", productTitle: "Classic Tee" });
    expect(res.layers).toEqual([{ area: "Front", layers: [{ kind: "Text", detail: expect.stringContaining("“HELLO” · Inter") }] }]);
    expect(res.printFiles).toHaveLength(1);
    const url = new URL(res.printFiles[0].url);
    expect(url.origin).toBe("https://app.test");
    const exp = Number(url.searchParams.get("exp"));
    expect(exp - Date.now() / 1000).toBeLessThanOrEqual(30 * 60 + 1);
    expect(verifyFileSignature(res.printFiles[0].id, url.searchParams.get("exp"), url.searchParams.get("sig"))).toBe(true);
  });

  it("404s for another shop's design", async () => {
    const d = await design("other.myshopify.com");
    await expect(detailLoader(routeArgs(get(`/app/designs/${d.id}`), { id: d.id }))).rejects.toMatchObject({ status: 404 });
    await expect(detailAction(routeArgs(post("regenerate"), { id: d.id }))).rejects.toMatchObject({ status: 404 });
  });

  it("queues one render job however many times regenerate is pressed", async () => {
    const d = await design(SHOP, { status: "ordered", orderId: "gid://shopify/Order/1", orderedAt: new Date() });
    await detailAction(routeArgs(post("regenerate"), { id: d.id }));
    await detailAction(routeArgs(post("regenerate"), { id: d.id }));
    const jobs = await h.client.job.findMany({ where: { dedupeKey: `render:${d.id}` } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ type: "render_design", shop: SHOP, status: "queued" });
  });

  it("marks ordered designs printed and back, but not drafts", async () => {
    const draft = await design(SHOP);
    expect(await detailAction(routeArgs(post("printed"), { id: draft.id }))).toEqual({ message: "Only ordered designs can change status" });
    expect((await h.client.design.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("draft");

    const d = await design(SHOP, { status: "ordered", orderId: "gid://shopify/Order/1", orderedAt: new Date() });
    await detailAction(routeArgs(post("printed"), { id: d.id }));
    expect((await h.client.design.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("printed");
    await detailAction(routeArgs(post("ordered"), { id: d.id }));
    expect((await h.client.design.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("ordered");
    expect(await detailAction(routeArgs(post("delete-everything"), { id: d.id }))).toEqual({ message: "Nothing to do" });
  });
});
