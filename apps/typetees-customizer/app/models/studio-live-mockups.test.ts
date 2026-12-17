// Realistic Mockup Preview: the customer's personalization drawn on the
// product photo on request (presentation only, nothing stored).
import { createHash } from "node:crypto";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { h, setupHarness, SHOP } from "../test/harness";
import { UV_SCALE } from "../studio/mockup/raster";
import { sampleView } from "../studio/mockup/test-fixtures";
import { parseMockupView } from "../studio/mockup/view";
import { storeStudioFile } from "./files.server";
import { viewConfigSha256 } from "./studio-mockups.server";
import { LiveMockupError, liveMockupInfo, liveMockupKit, liveMockupKitPart, orderSides, prewarmLiveKits, renderLiveMockup, resetLiveKitCaches, resetLiveMockupCaches } from "./studio-live-mockups.server";
import { gunzipSync } from "node:zlib";
import { decodeKitMap, KIT_UV_EMPTY } from "../studio/mockup/kit";
import type { PersonalizationZone, PrintArea } from "../customizer/schema";

setupHarness();
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const W = 64, H = 48;

async function png(width: number, height: number, channels: 1 | 3 | 4, fill: (x: number, y: number) => number[]) {
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fill(x, y), (y * width + x) * channels);
  return sharp(data, { raw: { width, height, channels } }).png().toBuffer();
}

async function viewAssets() {
  const uv = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      uv.writeUInt16LE(Math.round(((x + 0.5) / 32) * UV_SCALE), (y * 32 + x) * 4);
      uv.writeUInt16LE(Math.round(((y + 0.5) / 32) * UV_SCALE), (y * 32 + x) * 4 + 2);
    }
  return {
    "background.png": await png(W, H, 3, () => [235, 235, 235]),
    "highlights.png": await png(W, H, 4, () => [0, 0, 0, 0]),
    // Handle on the left of the exported square (x 8..15).
    "fill-handle.png": await png(W, H, 1, (x) => [x >= 8 && x < 16 ? 255 : 0]),
    "design-mask.png": await png(W, H, 1, () => [255]),
    "shading.png": await png(W, H, 4, () => [255, 255, 255, 255]),
    "uv.bin": uv,
  } as Record<string, Buffer>;
}

const zone: PersonalizationZone = {
  id: "name", areaId: "wrap", label: "Name", kind: "text", options: [], placeholder: "", defaultValue: "", required: true,
  maxLength: 12, uppercase: true, font: "Bebas Neue", color: "#111111", box: { x: 0.05, y: 0.3, width: 0.4, height: 0.4 },
  maxSizePt: 60, minSizePt: 12, align: "center", rotation: 0,
};

async function storeAsset(bytes: Buffer, kind: "studio_artwork" | "studio_mockup_asset") {
  return (await storeStudioFile({ shop: SHOP, kind, bytes, mimeType: kind === "studio_artwork" ? "image/png" : "application/octet-stream", sha256: sha(bytes) })).file;
}

async function mockupTemplate(baseId: string, version: number, viewOver: Record<string, unknown> = {}) {
  const assets = await viewAssets();
  const files = new Map<string, string>();
  for (const [k, b] of Object.entries(assets)) files.set(k, (await storeAsset(b, "studio_mockup_asset")).id);
  const views = ["mug-front", "mug-back"].map((key, i) => {
    const config = sampleView({ key, label: key, ...viewOver });
    return {
      key, label: key, kind: "angled", sortOrder: i, config, configSha256: viewConfigSha256(config),
      assets: { create: [...files].map(([assetKey, fileId]) => ({ assetKey, role: assetKey.replace(/\..*$/, ""), fileId })) },
    };
  });
  const t = await h.client.mockupTemplate.create({ data: { shop: SHOP, productBaseId: baseId, key: "md1231", version, name: `MD1231 v${version}`, views: { create: views } } });
  return h.client.mockupTemplate.update({ where: { id: t.id }, data: { status: "active", lockedAt: new Date() } });
}

async function artworkVersion(artworkId: string, baseId: string, profileId: string, version: number, colourLeft: number[]) {
  const master = await png(200, 100, 4, (x) => (x < 100 ? [...colourLeft, 255] : [0, 0, 255, 255]));
  const file = await storeAsset(master, "studio_artwork");
  const v = await h.client.artworkVersion.create({
    data: { artworkId, version, productBaseId: baseId, customizationProfileId: profileId, artworkType: "panel_set", layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: file.id }] } },
  });
  await h.client.artworkVersion.update({ where: { id: v.id }, data: { status: "approved", lockedAt: new Date() } });
  return { version: v, file, master };
}

/** Locked mug base (White/Black/Navy), profile with a name zone, approved artwork v1, active mockup template v1 (2 views × 2 sides). */
async function pilot() {
  const now = new Date();
  const base = await h.client.productBase.create({
    data: {
      shop: SHOP, key: "mug-11oz", version: 1, category: "mug", name: "11 oz two-tone mug", supplier: "PrintDoors", supplierProductId: "2891",
      variants: {
        create: [
          { key: "white", supplierVariantCode: "W", sortOrder: 0 },
          { key: "black", supplierVariantCode: "B", sortOrder: 1, mockupColours: { handle: "#1b1c1f", inside: "#1b1c1f" } },
          { key: "navy", supplierVariantCode: "N", sortOrder: 2, mockupColours: { handle: "#1f2b4a", inside: "#1f2b4a" } },
        ],
      },
      productionTemplates: { create: [{ areaKey: "wrap", label: "Wrap", widthMm: "100", heightMm: "50", dpi: 150, wraps: true }] },
    },
  });
  await h.client.productBase.update({ where: { id: base.id }, data: { status: "active", lockedAt: now } });
  const profile = await h.client.customizationProfile.create({ data: { shop: SHOP, key: "name", version: 1, name: "Name", zones: { create: [{ key: "name", areaKey: "wrap", kind: "text", definition: zone as never }] } } });
  await h.client.customizationProfile.update({ where: { id: profile.id }, data: { status: "active", lockedAt: now } });
  const artwork = await h.client.artwork.create({ data: { shop: SHOP, key: "daily-mood", title: "Daily Mood" } });
  const v1 = await artworkVersion(artwork.id, base.id, profile.id, 1, [255, 0, 0]);
  const template = await mockupTemplate(base.id, 1);
  return { base, profile, artwork, v1, template };
}

const PRODUCT = "gid://shopify/Product/42";
const BLACK = "gid://shopify/ProductVariant/1";
const NAVY = "gid://shopify/ProductVariant/2";

async function studioProduct() {
  const p = await pilot();
  const variants = await h.client.productBaseVariant.findMany({ where: { productBaseId: p.base.id } });
  const id = (k: string) => variants.find((v) => v.key === k)!.id;
  await h.client.customizerTemplate.create({
    data: {
      shop: SHOP, productId: PRODUCT, productTitle: "Daily Mood Club Mug", productHandle: "daily-mood-club-mug", config: "{}",
      artworkVersionId: p.v1.version.id, studioVariantMap: { [BLACK]: id("black"), [NAVY]: id("navy") },
    },
  });
  return p;
}

const render = (over: Partial<Parameters<typeof renderLiveMockup>[0]> = {}) =>
  renderLiveMockup({ shop: SHOP, productId: PRODUCT, variantId: BLACK, index: 0, fields: { name: "maya" }, ...over });

async function pixelOf(image: Buffer, x: number, y: number) {
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

beforeEach(() => {
  resetLiveMockupCaches();
  resetLiveKitCaches();
});

describe("realistic mockup preview", () => {
  it("is available only for Studio products with a mockup template", async () => {
    expect(await liveMockupInfo(SHOP, PRODUCT)).toEqual({ available: false, images: 0 });
    await studioProduct();
    expect(await liveMockupInfo(SHOP, PRODUCT)).toEqual({ available: true, images: 2 });
    await expect(render({ productId: "gid://shopify/Product/999" })).rejects.toMatchObject({ status: 404 });
  });

  it("renders the personalization on the product photo in the variant's colours, and stores nothing", async () => {
    await studioProduct();
    const files = await h.client.storedFile.count();
    const black = await render();
    const meta = await sharp(black.image).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 256, 256]); // engine output size, never enlarged
    const navy = await render({ variantId: NAVY });
    expect(navy.etag).not.toBe(black.etag);
    // Handle (left of the square on the unmirrored side) follows the variant colour.
    const [b, n] = [await pixelOf(black.image, 20, 128), await pixelOf(navy.image, 20, 128)];
    expect(b[0]).toBeLessThan(60);
    expect(n[2]).toBeGreaterThan(n[0]);
    // Unknown variant: first enabled base variant (white).
    expect((await pixelOf((await render({ variantId: null })).image, 20, 128))[0]).toBeGreaterThan(200);
    expect(await h.client.storedFile.count()).toBe(files);
    expect(await h.client.generatedMockup.count()).toBe(0);
  });

  it("validates like a customer save, normalizes values and reuses cached renders", async () => {
    await studioProduct();
    const a = await render({ fields: { name: "  maya " } });
    const b = await render({ fields: { name: "MAYA" } });
    expect(b.etag).toBe(a.etag);
    expect(b.image.equals(a.image)).toBe(true);
    const plain = await render({ fields: { name: "LEO" } });
    expect(plain.etag).not.toBe(a.etag);
    await expect(render({ fields: {} })).rejects.toMatchObject({ status: 422, body: { error: "invalid", errors: { "fields.name": expect.any(String) } } });
    await expect(render({ fields: { name: "😀" } })).rejects.toBeInstanceOf(LiveMockupError);
    await expect(render({ index: 5 })).rejects.toMatchObject({ status: 404 });
  });

  it("puts the side that shows a zone first", () => {
    const view = parseMockupView(sampleView());
    const area: PrintArea = { id: "wrap", label: "Wrap", mockupUrl: "", box: { x: 0, y: 0, width: 1, height: 1 }, widthIn: 100 / 25.4, heightIn: 50 / 25.4 };
    expect(orderSides(view, [area], [zone]).map((s) => [s.sideKey, s.personalized])).toEqual([["left-panel", true], ["right-panel", false]]);
    const right = { ...zone, box: { ...zone.box, x: 0.6 } };
    expect(orderSides(view, [area], [right]).map((s) => s.sideKey)).toEqual(["right-panel", "left-panel"]);
  });
});

describe("live stage drafts", () => {
  it("renders blank or invalid values as empty zones instead of failing", async () => {
    await studioProduct();
    const empty = await render({ fields: {}, draft: true });
    const bad = await render({ fields: { name: "😀" }, draft: true });
    expect(bad.etag).toBe(empty.etag);
    const named = await render({ fields: { name: "maya" }, draft: true });
    expect(named.etag).not.toBe(empty.etag);
    // Same normalized sample as a full render.
    expect((await render({ fields: { name: "MAYA" } })).image.equals(named.image)).toBe(true);
  });
});

describe("browser preview kit", () => {
  const part = (p: "map" | "hl" | "base" | "art", over: Partial<Parameters<typeof liveMockupKitPart>[0]> = {}) =>
    liveMockupKitPart({ shop: SHOP, productId: PRODUCT, part: p, side: 0, variantId: BLACK, ...over });

  it("serves a manifest and immutable parts for Studio products only, storing nothing", async () => {
    await expect(liveMockupKit(SHOP, PRODUCT)).rejects.toMatchObject({ status: 404 });
    await studioProduct();
    const files = await h.client.storedFile.count();
    const m = await liveMockupKit(SHOP, PRODUCT);
    expect(m).toMatchObject({ version: 1, area: { id: "wrap", wraps: true }, sides: [{ key: "left-panel", personalized: true, highlights: false }, { key: "right-panel", personalized: false, highlights: false }] });
    expect(m.size).toBe(48); // the 48 px square of the 64x48 fixture, never enlarged
    expect((await liveMockupKit(SHOP, PRODUCT)).key).toBe(m.key);

    const map = decodeKitMap(gunzipSync((await part("map")).bytes));
    expect(map.size).toBe(48);
    expect(map.u.some((u) => u !== KIT_UV_EMPTY)).toBe(true);
    const art = await sharp((await part("art")).bytes).metadata();
    expect(art.format).toBe("webp");
    // The fixture's highlights layer is empty, so the manifest says there is none.
    await expect(part("hl")).rejects.toMatchObject({ status: 404 });
    expect(await h.client.storedFile.count()).toBe(files);
    await expect(part("map", { side: 7 })).rejects.toMatchObject({ status: 404 });
  });

  it("gives each variant its own base photo colours", async () => {
    await studioProduct();
    const black = await part("base");
    const navy = await part("base", { variantId: NAVY });
    expect(black.key).not.toBe(navy.key);
    // Handle sits at the left of the unmirrored square (x 0..7 of 48).
    const [b, n] = [await pixelOf(black.bytes, 3, 24), await pixelOf(navy.bytes, 3, 24)];
    expect(b[0]).toBeLessThan(60);
    expect(n[2]).toBeGreaterThan(n[0]);
  });

  it("prewarms kits of live products and skips products without a mockup", async () => {
    expect(await prewarmLiveKits()).toBe(0);
    await studioProduct();
    expect(await prewarmLiveKits()).toBe(1);
  });
});
