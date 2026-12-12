// Applying an approved Studio artwork version to a customizer template, and
// printing orders from the approved file in storage (checksum-verified).
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { h, pngBytes, proxyRequest, routeArgs, setupHarness, SHOP } from "../test/harness";
import { action as saveAction } from "../routes/proxy.designs";
import { action as orderCreated } from "../routes/webhooks.orders.create";
import { upsertTemplate } from "./templates.server";
import { readFileBytes, storeStudioFile } from "./files.server";
import { applyArtworkVersionToTemplate, StudioStateError } from "./studio.server";
import { StudioCompileError } from "../studio/compile";
import { defaultTemplateConfig, toStorefrontConfig, type PersonalizationZone } from "../customizer/schema";
import type { TemplateSnapshotPayload } from "./snapshots.server";
import { runDueJobs } from "../worker.server";
import { storage } from "../services/storage.server";

setupHarness();

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const zone: PersonalizationZone = {
  id: "name", areaId: "wrap", label: "Name", kind: "text", options: [], placeholder: "", defaultValue: "", required: true,
  maxLength: 12, uppercase: true, font: "Bebas Neue", color: "#111111", box: { x: 0.1, y: 0.6, width: 0.4, height: 0.2 },
  maxSizePt: 48, minSizePt: 18, align: "center", rotation: 0,
};

/** Locked base (wrap 225 × 96.4 mm @150 dpi), active profile, approved artwork v1 with a red master. */
async function approvedVersion(opts: { lock?: boolean } = {}) {
  const lock = opts.lock !== false;
  const c = h.client;
  const base = await c.productBase.create({
    data: {
      shop: SHOP, key: "mug-11oz-pd", version: 1, category: "mug", name: "11 oz mug", supplier: "PrintDoors", supplierProductId: "6795",
      variants: { create: [{ key: "white", supplierVariantCode: "PD-W" }, { key: "black", supplierVariantCode: "PD-B", enabled: false }] },
      productionTemplates: { create: [{ areaKey: "wrap", label: "Wrap", widthMm: "225", heightMm: "96.4", dpi: 150, wraps: true }] },
    },
    include: { variants: true },
  });
  const profile = await c.customizationProfile.create({
    data: { shop: SHOP, key: "name", version: 1, name: "Name", zones: { create: [{ key: "name", areaKey: "wrap", kind: "text", definition: zone as never }] } },
  });
  const master = await pngBytes(1329, 569, { r: 220, g: 20, b: 20, alpha: 1 });
  const { file } = await storeStudioFile({ shop: SHOP, kind: "studio_artwork", bytes: master, mimeType: "image/png", sha256: sha(master), width: 1329, height: 569 });
  const artwork = await c.artwork.create({ data: { shop: SHOP, key: "daily-mood", title: "Daily Mood" } });
  const version = await c.artworkVersion.create({
    data: { artworkId: artwork.id, version: 1, productBaseId: base.id, customizationProfileId: profile.id, artworkType: "panel_set", layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: file.id }] } },
  });
  if (lock) {
    const now = new Date();
    await c.productBase.update({ where: { id: base.id }, data: { status: "active", lockedAt: now } });
    await c.customizationProfile.update({ where: { id: profile.id }, data: { status: "active", lockedAt: now } });
    await c.artworkVersion.update({ where: { id: version.id }, data: { status: "approved", lockedAt: now } });
  }
  const current = defaultTemplateConfig();
  current.dpi = 300;
  current.areas = [{ id: "wrap", label: "Wrap", mockupUrl: "", box: { x: 0.05, y: 0.2, width: 0.9, height: 0.5 }, widthIn: 9, heightIn: 4, artworkUrl: "https://cdn.shopify.com/preview.png" }];
  const template = await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Daily Mood Mug" }, current);
  return { base, profile, file, version, template, master };
}

describe("applyArtworkVersionToTemplate", () => {
  it("compiles the approved version into the template and links it", async () => {
    const { version, template, base, file } = await approvedVersion();
    const white = base.variants.find((v) => v.key === "white")!;
    const { config } = await applyArtworkVersionToTemplate({ shop: SHOP, templateId: template.id, artworkVersionId: version.id, variantMap: { "gid://shopify/ProductVariant/7": white.id } });
    expect(config.dpi).toBe(150);
    expect(config.areas[0]).toMatchObject({ id: "wrap", widthIn: 8.8583, heightIn: 3.7953, artworkFileId: file.id, artworkSha256: file.sha256, artworkUrl: "https://cdn.shopify.com/preview.png", box: { x: 0.05, y: 0.2, width: 0.9, height: 0.5 } });
    expect(config.zones.map((z) => z.id)).toEqual(["name"]);
    const row = await h.client.customizerTemplate.findUniqueOrThrow({ where: { id: template.id } });
    expect(row.artworkVersionId).toBe(version.id);
    expect(row.studioVariantMap).toEqual({ "gid://shopify/ProductVariant/7": white.id });
    // The storefront metafield never carries the private file reference.
    const pub = JSON.stringify(toStorefrontConfig(config));
    expect(pub).not.toContain(file.id);
    expect(pub).not.toContain("artworkSha256");
    expect(pub).toContain("preview.png");
  });

  it("only applies locked, approved versions of a locked base and profile, with a valid variant map", async () => {
    const draft = await approvedVersion({ lock: false });
    const apply = (variantMap?: Record<string, string>) => applyArtworkVersionToTemplate({ shop: SHOP, templateId: draft.template.id, artworkVersionId: draft.version.id, variantMap });
    await expect(apply()).rejects.toThrow(/approved/);
    await h.client.artworkVersion.update({ where: { id: draft.version.id }, data: { status: "approved", lockedAt: new Date() } });
    await expect(apply()).rejects.toThrow(/product base/);
    await h.client.productBase.update({ where: { id: draft.base.id }, data: { status: "active", lockedAt: new Date() } });
    await expect(apply()).rejects.toThrow(/profile/);
    await h.client.customizationProfile.update({ where: { id: draft.profile.id }, data: { status: "active", lockedAt: new Date() } });
    const black = draft.base.variants.find((v) => v.key === "black")!;
    await expect(apply({ "gid://shopify/ProductVariant/7": black.id })).rejects.toThrow(StudioStateError); // disabled variant
    await expect(apply({ "7": draft.base.variants[0].id })).rejects.toThrow(/Shopify variant/);
    await expect(applyArtworkVersionToTemplate({ shop: "other.myshopify.com", templateId: draft.template.id, artworkVersionId: draft.version.id })).rejects.toThrow(/not found/);
    await apply();
  });

  it("reports compile problems without touching the template", async () => {
    const { version, template, file } = await approvedVersion({ lock: false });
    await h.client.artworkLayer.create({ data: { artworkVersionId: version.id, areaKey: "wrap", key: "badge", role: "placed", fileId: file.id, scale: 0.4 } });
    const now = new Date();
    await h.client.productBase.updateMany({ data: { status: "active", lockedAt: now } });
    await h.client.customizationProfile.updateMany({ data: { status: "active", lockedAt: now } });
    await h.client.artworkVersion.update({ where: { id: version.id }, data: { status: "approved", lockedAt: now } });
    const before = await h.client.customizerTemplate.findUniqueOrThrow({ where: { id: template.id } });
    await expect(applyArtworkVersionToTemplate({ shop: SHOP, templateId: template.id, artworkVersionId: version.id })).rejects.toThrow(StudioCompileError);
    expect(await h.client.customizerTemplate.findUniqueOrThrow({ where: { id: template.id } })).toEqual(before);
  });
});

async function orderStudioDesign() {
  const s = await approvedVersion();
  await applyArtworkVersionToTemplate({ shop: SHOP, templateId: s.template.id, artworkVersionId: s.version.id });
  const res = await saveAction(routeArgs(proxyRequest("/proxy/designs", { method: "POST", body: JSON.stringify({ productId: "42", variantId: "7", design: { fields: { name: "maya" } } }) })));
  const saved = (await res.json()) as { designId: string };
  expect(saved.designId).toBeTruthy();
  h.webhook.mockResolvedValue({
    shop: SHOP, topic: "ORDERS_CREATE",
    payload: { id: 1001, admin_graphql_api_id: "gid://shopify/Order/1001", name: "#1001", created_at: "2026-12-12T10:00:00Z", line_items: [{ id: 1, admin_graphql_api_id: "gid://shopify/LineItem/1", product_id: 42, properties: [{ name: "_design_id", value: saved.designId }] }] },
  });
  await orderCreated(routeArgs(new Request("https://app.test/webhooks", { method: "POST" })));
  return { ...s, designId: saved.designId };
}

describe("printing Studio templates", () => {
  it("prints the approved artwork from storage (no CDN download) under the customer's zone text", async () => {
    const { designId, file } = await orderStudioDesign();
    const design = await h.client.design.findUniqueOrThrow({ where: { id: designId }, include: { templateSnapshot: true } });
    const payload = design.templateSnapshot!.payload as unknown as TemplateSnapshotPayload;
    expect(payload.customizerTemplate.config.areas[0]).toMatchObject({ artworkFileId: file.id, artworkSha256: file.sha256 });
    expect(payload.studio?.artworkVersion.layers[0].file.sha256).toBe(file.sha256);

    // Any network download would fail the job: the artwork must come from storage.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in this test"));
    expect(await runDueJobs()).toBe(1);
    fetchSpy.mockRestore();
    const job = await h.client.job.findFirstOrThrow({ where: { type: "render_design" } });
    expect(job.lastError).toBeNull();
    const png = await h.client.storedFile.findFirstOrThrow({ where: { designId, kind: "print_png" } });
    expect([png.width, png.height]).toEqual([1329, 569]); // 225 × 96.4 mm at 150 dpi
    const { data } = await sharp((await readFileBytes(png))!).raw().toBuffer({ resolveWithObject: true });
    // Top-left corner is the red master artwork (the name zone is lower left).
    expect([data[0], data[1], data[2]]).toEqual([220, 20, 20]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses to print when the stored artwork no longer matches the approved checksum", async () => {
    const { designId, file } = await orderStudioDesign();
    await storage().put(file.storageKey, await pngBytes(10, 10, { r: 0, g: 0, b: 255, alpha: 1 }), "image/png");
    await runDueJobs();
    const job = await h.client.job.findFirstOrThrow({ where: { type: "render_design" } });
    expect(job.lastError).toMatch(/checksum mismatch/);
    expect(await h.client.storedFile.count({ where: { designId, kind: "print_png" } })).toBe(0);
  });
});
