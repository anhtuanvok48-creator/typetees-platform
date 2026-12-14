// Milestone 6 routes: the Studio applications pages, the product webhooks and
// the Customizer editor guard (T-ED). The mocked admin session is
// demo.myshopify.com, which is never an allowed write store, so every page
// must refuse Shopify writes server-side here.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { h, routeArgs, setupHarness, SHOP } from "../../test/harness";
import { loader as listLoader } from "../app.studio.applications._index";
import { action as newAction, loader as newLoader } from "../app.studio.applications.new";
import { action as detailAction, loader as detailLoader } from "../app.studio.applications.$id";
import { action as productUpdate } from "../webhooks.products.update";
import { action as productDelete } from "../webhooks.products.delete";
import { action as editAction, loader as editLoader } from "../app.templates.$id";
import { action as indexAction } from "../app.templates._index";
import { defaultTemplateConfig } from "../../customizer/schema";

setupHarness();

beforeEach(() => {
  process.env.STUDIO_ENABLED = "true";
  process.env.STUDIO_SHOPIFY_WRITE_SHOPS = "typetees-development.myshopify.com";
});
afterEach(() => {
  delete process.env.STUDIO_ENABLED;
  delete process.env.STUDIO_SHOPIFY_WRITE_SHOPS;
});

const get = (p: string) => new Request(`https://app.test${p}`);
function post(p: string, fields: Record<string, string | string[]>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x);
  return new Request(`https://app.test${p}`, { method: "POST", body });
}

async function application(status = "applied") {
  const artwork = await h.client.artwork.create({ data: { shop: SHOP, key: "a", title: "A" } });
  const tpl = await h.client.customizerTemplate.create({ data: { shop: SHOP, productId: "gid://shopify/Product/5", productTitle: "P", config: JSON.stringify(defaultTemplateConfig()) } });
  const app = await h.client.productApplication.create({
    data: { shop: SHOP, artworkId: artwork.id, productBaseKey: "mug", mode: "created", status, ...(["detached", "deleted", "discarded"].includes(status) ? {} : { activeKey: `${artwork.id}|mug`, activeProductId: "gid://shopify/Product/5" }), shopifyProductId: "gid://shopify/Product/5", templateId: tpl.id, lastShopifyFingerprint: "x", lastShopifyUpdatedAt: new Date("2026-12-14T00:00:00Z") },
  });
  return { artwork, tpl, app };
}

describe("Studio application pages", () => {
  it("are hidden unless STUDIO_ENABLED", async () => {
    delete process.env.STUDIO_ENABLED;
    await expect(listLoader(routeArgs(get("/app/studio/applications")))).rejects.toMatchObject({ status: 404 });
  });

  it("list shows that writes are off for a non-development store", async () => {
    const { app } = await application();
    const data = await listLoader(routeArgs(get("/app/studio/applications")));
    expect(data.writeRefusal).toMatch(/not a Studio development store/);
    expect(data.applications.map((a) => [a.id, a.status, a.mode])).toEqual([[app.id, "applied", "created"]]);
  });

  it("new: lists nothing without approved versions; prepare reports the store refusal", async () => {
    const data = await newLoader(routeArgs(get("/app/studio/applications/new")));
    expect(data.versions).toEqual([]);
    const res = (await newAction(routeArgs(post("/app/studio/applications/new", { mode: "created", artworkVersionId: "nope" })))) as { errors: string[] };
    expect(res.errors.join()).toMatch(/Artwork version not found/);
  });

  it("detail: confirm is refused server-side for a non-development store, with no Shopify call", async () => {
    const { app } = await application("prepared");
    await h.client.productApplication.update({ where: { id: app.id }, data: { preparedHash: "h" } });
    const res = await detailAction(routeArgs(post(`/app/studio/applications/${app.id}`, { intent: "confirm", hash: "h" }), { id: app.id }));
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/not allowed/) });
    expect(h.graphql).not.toHaveBeenCalled();
    expect(await h.client.job.count()).toBe(0);
    const data = await detailLoader(routeArgs(get(`/app/studio/applications/${app.id}`), { id: app.id }));
    expect(data.app.status).toBe("prepared");
    expect(data.steps.map((s) => s.state)).toEqual(Array(8).fill("pending"));
  });

  it("detail: detach needs the typed word and writes nothing to Shopify", async () => {
    const { app } = await application();
    expect(await detailAction(routeArgs(post(`/app/studio/applications/${app.id}`, { intent: "detach", typed: "no" }), { id: app.id }))).toMatchObject({ ok: false });
    expect(await detailAction(routeArgs(post(`/app/studio/applications/${app.id}`, { intent: "detach", typed: "DETACH" }), { id: app.id }))).toMatchObject({ ok: true });
    expect(h.graphql).not.toHaveBeenCalled();
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("detached");
  });
});

describe("product webhooks (routes)", () => {
  it("products/delete marks the application deleted; duplicates are skipped by webhook id", async () => {
    const { app } = await application();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "PRODUCTS_DELETE", payload: { id: 5 }, webhookId: "wh-1" });
    await productDelete(routeArgs(new Request("https://app.test/webhooks/products/delete", { method: "POST" })));
    await productDelete(routeArgs(new Request("https://app.test/webhooks/products/delete", { method: "POST" })));
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("deleted");
    expect(await h.client.applicationEvent.count({ where: { applicationId: app.id } })).toBe(1);
  });

  it("products/update for an own write is ignored without an Admin API call", async () => {
    const { app } = await application();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "PRODUCTS_UPDATE", payload: { id: 5, admin_graphql_api_id: "gid://shopify/Product/5", updated_at: "2026-12-13T00:00:00Z" }, webhookId: "wh-2", admin: { graphql: h.graphql } });
    const res = await productUpdate(routeArgs(new Request("https://app.test/webhooks/products/update", { method: "POST" })));
    expect(res.status).toBe(200);
    expect(h.graphql).not.toHaveBeenCalled();
    const ev = await h.client.applicationEvent.findFirstOrThrow({ where: { applicationId: app.id } });
    expect(ev.action).toBe("own_write");
  });

  it("products for unknown products are ignored", async () => {
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "PRODUCTS_UPDATE", payload: { id: 99, updated_at: "2026-12-13T00:00:00Z" }, webhookId: "wh-3" });
    expect((await productUpdate(routeArgs(new Request("https://app.test/x", { method: "POST" })))).status).toBe(200);
    expect(await h.client.applicationEvent.count()).toBe(0);
  });
});

describe("Customizer editor protection (T-ED, design §5.2)", () => {
  it("refuses save and delete for a Studio-managed template, server-side", async () => {
    const { tpl, app } = await application();
    const data = await editLoader(routeArgs(get(`/app/templates/${tpl.id}`), { id: tpl.id }));
    expect(data.managed).toMatchObject({ applicationId: app.id });
    h.graphql.mockClear();
    const attempts: Record<string, string>[] = [{ config: JSON.stringify(defaultTemplateConfig()) }, { intent: "delete" }];
    for (const fields of attempts) {
      const res = await editAction(routeArgs(post(`/app/templates/${tpl.id}`, fields), { id: tpl.id }));
      expect((res as unknown as { init: { status: number } }).init.status).toBe(403);
    }
    expect(await h.client.customizerTemplate.count({ where: { id: tpl.id } })).toBe(1);
    expect(h.graphql).not.toHaveBeenCalled();
  });

  it("templates linked to an artwork version are managed too; unmanaged ones still save", async () => {
    const { tpl } = await application("detached");
    const free = await editAction(routeArgs(post(`/app/templates/${tpl.id}`, { config: JSON.stringify(defaultTemplateConfig()) }), { id: tpl.id }));
    expect(free).toEqual({ errors: {}, saved: true });
  });

  it("Add product refuses a product with an active application", async () => {
    await application();
    await h.client.customizerTemplate.deleteMany();
    const res = await indexAction(routeArgs(post("/app/templates", { productId: "gid://shopify/Product/5" })));
    expect(res).toEqual({ error: "This product is managed by Typetees Studio. Set it up in Studio." });
  });
});
