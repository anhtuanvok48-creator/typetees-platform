import { describe, expect, it } from "vitest";
import { h, pngBytes, proxyRequest, routeArgs, setupHarness, SHOP } from "../../test/harness";
import { action as uploadAction } from "../proxy.uploads";
import { action as saveAction, loader as listLoader } from "../proxy.designs";
import { action as designAction, loader as designLoader } from "../proxy.designs.$id";
import { loader as fontLoader } from "../proxy.fonts.$file";
import { loader as fileLoader } from "../files.$id";
import { upsertTemplate } from "../../models/templates.server";
import { defaultTemplateConfig } from "../../customizer/schema";
import { linkDesignToOrder } from "../../models/designs.server";
import { requireProxy } from "../../services/proxy.server";

setupHarness();
const PRODUCT = "gid://shopify/Product/42";

async function template(mutate?: (c: ReturnType<typeof defaultTemplateConfig>) => void) {
  const config = defaultTemplateConfig();
  mutate?.(config);
  return upsertTemplate(SHOP, { id: PRODUCT, title: "Classic Tee", handle: "classic-tee" }, config);
}

async function upload(bytes: Uint8Array | string, productId = "42", customerId?: string) {
  const form = new FormData();
  form.set("productId", productId);
  form.set("file", new File([bytes as BlobPart], "logo.png", { type: "image/png" }));
  return uploadAction(routeArgs(proxyRequest("/proxy/uploads", { method: "POST", body: form, customerId })));
}

const post = (pathname: string, body: unknown, customerId?: string) =>
  proxyRequest(pathname, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" }, customerId });

const textLayer = { id: "t1", type: "text", text: "Hello", font: "Inter", color: "#000000", sizePt: 48, align: "center", x: 0.5, y: 0.5, rotation: 0 };

describe("uploads", () => {
  it("stores a normalized image and returns a signed URL that serves it", async () => {
    await template();
    const res = await upload(await pngBytes(800, 400));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ width: 800, height: 400 });
    const url = new URL(body.url);
    const file = await fileLoader(routeArgs(new Request(url), { id: body.uploadId }));
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Type")).toBe("image/png");
    expect(file.headers.get("X-Content-Type-Options")).toBe("nosniff");

    url.searchParams.set("sig", "forged");
    expect((await fileLoader(routeArgs(new Request(url), { id: body.uploadId }))).status).toBe(403);
  });

  it("rejects non-images, products without templates, disabled images and missing app", async () => {
    await template();
    expect((await upload("not an image")).status).toBe(422);
    expect((await upload(await pngBytes(10, 10), "999")).status).toBe(404);
    await template((c) => (c.images.enabled = false));
    expect((await upload(await pngBytes(10, 10))).status).toBe(403);
    h.proxy.shop = null;
    expect((await upload(await pngBytes(10, 10))).status).toBe(401);
  });

  it("rate limits uploads per client", async () => {
    await template();
    const img = await pngBytes(10, 10);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await upload(img)).status);
    expect(statuses.slice(0, 20).every((s) => s === 201)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it("caps each shop even when clients rotate their forwarded IP", async () => {
    const limit = { name: "spoof-test", max: 2, windowMs: 60_000 };
    const call = (ip: string) => {
      const req = proxyRequest("/proxy/designs");
      const headers = new Headers(req.headers);
      headers.set("x-forwarded-for", ip);
      return requireProxy(new Request(req.url, { headers }), limit);
    };
    for (let i = 0; i < 50; i++) await call(`10.0.0.${i}`);
    await expect(call("10.0.1.1")).rejects.toMatchObject({ status: 429 });
  });
});

describe("designs", () => {
  it("saves a design with text and an uploaded image and returns cart properties", async () => {
    await template();
    const up = await (await upload(await pngBytes(3000, 3000))).json();
    const res = await saveAction(
      routeArgs(post("/proxy/designs", {
        productId: "42",
        variantId: "7",
        design: { areas: { front: [textLayer], back: [{ id: "i1", type: "image", uploadId: up.uploadId, x: 0.5, y: 0.5, width: 0.5, rotation: 0 }] } },
      })),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.properties).toEqual({ Design: "Front: “Hello” · Back: 1 image", _design_id: body.designId });
    expect(body.token).toHaveLength(32);
    const file = await h.client.storedFile.findUniqueOrThrow({ where: { id: up.uploadId } });
    expect(file.designId).toBe(body.designId); // upload now owned by the design
  });

  it("returns field errors for invalid designs", async () => {
    await template();
    const res = await saveAction(routeArgs(post("/proxy/designs", { productId: "42", design: { areas: { front: [{ ...textLayer, font: "Nope" }] } } })));
    expect(res.status).toBe(422);
    expect((await res.json()).errors).toHaveProperty(["areas.front.0.font"]);
  });

  it("can't use another shop's upload", async () => {
    await template();
    const up = await (await upload(await pngBytes(3000, 3000))).json();
    await h.client.storedFile.update({ where: { id: up.uploadId }, data: { shop: "other.myshopify.com" } });
    const res = await saveAction(routeArgs(post("/proxy/designs", {
      productId: "42",
      design: { areas: { front: [{ id: "i1", type: "image", uploadId: up.uploadId, x: 0.5, y: 0.5, width: 0.3, rotation: 0 }] } },
    })));
    expect(res.status).toBe(422);
  });

  it("reopens with the token, updates in place, and hides it from others", async () => {
    await template();
    const saved = await (await saveAction(routeArgs(post("/proxy/designs", { productId: "42", design: { areas: { front: [textLayer] } } })))).json();

    const open = await designLoader(routeArgs(proxyRequest(`/proxy/designs/${saved.designId}?token=${saved.token}`), { id: saved.designId }));
    expect(open.status).toBe(200);
    expect((await open.json()).document.areas.front[0].text).toBe("Hello");

    const wrong = await designLoader(routeArgs(proxyRequest(`/proxy/designs/${saved.designId}?token=nope`), { id: saved.designId }));
    expect(wrong.status).toBe(404);

    const upd = await saveAction(routeArgs(post("/proxy/designs", {
      productId: "42", designId: saved.designId, token: saved.token,
      design: { areas: { front: [{ ...textLayer, text: "Updated" }] } },
    })));
    expect(upd.status).toBe(200);
    expect((await upd.json()).designId).toBe(saved.designId);

    // Without the token an "update" creates a separate design instead.
    const other = await (await saveAction(routeArgs(post("/proxy/designs", {
      productId: "42", designId: saved.designId, token: "guess", design: { areas: { front: [textLayer] } },
    })))).json();
    expect(other.designId).not.toBe(saved.designId);
    expect(await h.client.design.count()).toBe(2);
  });

  it("lists a logged-in customer's designs and lets them open without a token", async () => {
    await template();
    const saved = await (await saveAction(routeArgs(post("/proxy/designs", { productId: "42", design: { areas: { front: [textLayer] } } }, "555")))).json();
    const list = await (await listLoader(routeArgs(proxyRequest("/proxy/designs?productId=42", { customerId: "555" })))).json();
    expect(list).toMatchObject({ loggedIn: true, designs: [{ id: saved.designId, summary: "Front: “Hello”" }] });
    expect((await (await listLoader(routeArgs(proxyRequest("/proxy/designs", { customerId: "777" })))).json()).designs).toEqual([]);
    expect((await (await listLoader(routeArgs(proxyRequest("/proxy/designs")))).json()).loggedIn).toBe(false);

    const open = await designLoader(routeArgs(proxyRequest(`/proxy/designs/${saved.designId}`, { customerId: "555" }), { id: saved.designId }));
    expect(open.status).toBe(200);
    const denied = await designLoader(routeArgs(proxyRequest(`/proxy/designs/${saved.designId}`, { customerId: "777" }), { id: saved.designId }));
    expect(denied.status).toBe(404);
  });

  it("locks ordered designs and offers an editable copy", async () => {
    const t = await template();
    const saved = await (await saveAction(routeArgs(post("/proxy/designs", { productId: "42", design: { areas: { front: [textLayer] } } })))).json();
    await linkDesignToOrder({ shop: SHOP, designId: saved.designId, orderId: "gid://shopify/Order/1", orderName: "#1001", lineItemId: "gid://shopify/LineItem/9", orderedAt: new Date() });

    const locked = await saveAction(routeArgs(post("/proxy/designs", {
      productId: "42", designId: saved.designId, token: saved.token, design: { areas: { front: [textLayer] } },
    })));
    expect(locked.status).toBe(409);

    const copy = await designAction(routeArgs(post(`/proxy/designs/${saved.designId}`, { intent: "duplicate", token: saved.token }), { id: saved.designId }));
    expect(copy.status).toBe(201);
    const body = await copy.json();
    expect(body).toMatchObject({ editable: true, status: "draft" });
    expect(body.id).not.toBe(saved.designId);
    expect(t.id).toBeTruthy();
  });

  it("rejects oversized and malformed bodies", async () => {
    await template();
    const big = await saveAction(routeArgs(post("/proxy/designs", { productId: "42", pad: "x".repeat(70_000) })));
    expect(big.status).toBe(413);
    const bad = await saveAction(routeArgs(proxyRequest("/proxy/designs", { method: "POST", body: "{nope" })));
    expect(bad.status).toBe(400);
  });
});

describe("fonts", () => {
  it("serves catalog fonts and 404s anything else", async () => {
    const ok = await fontLoader(routeArgs(proxyRequest("/proxy/fonts/inter.ttf"), { file: "inter.ttf" }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toBe("font/ttf");
    expect((await ok.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
    expect((await fontLoader(routeArgs(proxyRequest("/x"), { file: "../../etc/passwd" }))).status).toBe(404);
  });
});
