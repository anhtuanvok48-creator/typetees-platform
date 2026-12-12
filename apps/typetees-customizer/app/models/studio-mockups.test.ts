// Milestone 4: mockup rendering on the existing job queue, with a small
// synthetic mug template (the engine itself is tested in app/studio/mockup).
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { h, setupHarness, SHOP } from "../test/harness";
import { LocalDiskStorage, setStorage, type StorageBackend } from "../services/storage.server";
import { storage } from "../services/storage.server";
import { UV_SCALE } from "../studio/mockup/raster";
import { sampleView } from "../studio/mockup/test-fixtures";
import { MOCKUP_ENGINE_VERSION } from "../studio/mockup/render.server";
import { compileTemplateConfig, StudioCompileError } from "../studio/compile";
import { readFileBytes, storeStudioFile } from "./files.server";
import { MockupRequestError, mockupWriteTarget, renderMockupJob, requestMockups, viewConfigSha256 } from "./studio-mockups.server";
import { loadStudioArtwork } from "../services/render-job.server";
import { runDueJobs } from "../worker.server";
import type { PersonalizationZone } from "../customizer/schema";

const { dir: STORAGE_DIR } = setupHarness();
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

const request = (p: Awaited<ReturnType<typeof pilot>>, extra: Partial<Parameters<typeof requestMockups>[0]> = {}) =>
  requestMockups({ shop: SHOP, artworkVersionId: p.v1.version.id, mockupTemplateId: p.template.id, ...extra });

async function pixel(fileId: string, x: number, y: number) {
  const file = await h.client.storedFile.findUniqueOrThrow({ where: { id: fileId } });
  const { data, info } = await sharp((await readFileBytes(file))!).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

/** Lets a job that failed run again now instead of after its backoff. */
async function retryNow() {
  await h.client.job.updateMany({ where: { status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
  return runDueJobs();
}

describe("mockup requests", () => {
  it("renders every view × side × White/Black/Navy as 256 px JPEG mockups, recorded on GeneratedMockup", async () => {
    const p = await pilot();
    const req = await request(p);
    expect(req).toMatchObject({ created: 12, reused: 0 });
    expect(req.jobs).toHaveLength(2); // one job per view
    expect(await runDueJobs()).toBe(2);
    expect(await h.client.job.count({ where: { status: "done" } })).toBe(2);

    const rows = await h.client.generatedMockup.findMany({ include: { file: true, productBaseVariant: true, view: true } });
    expect(rows).toHaveLength(12);
    for (const r of rows) {
      expect(r).toMatchObject({ status: "done", width: 256, height: 256, engineVersion: MOCKUP_ENGINE_VERSION, error: null });
      expect(r.renderedAt).not.toBeNull();
      expect(r.file).toMatchObject({ kind: "studio_mockup_render", mimeType: "image/jpeg", designId: null, width: 256, height: 256 });
      const bytes = (await readFileBytes(r.file!))!;
      expect(sha(bytes)).toBe(r.file!.sha256);
      const meta = await sharp(bytes).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 256, 256]);
    }
    expect(new Set(rows.map((r) => `${r.view.key}/${r.sideKey}/${r.productBaseVariant!.key}`)).size).toBe(12);
    expect(new Set(rows.map((r) => r.inputHash)).size).toBe(12);

    // Handle colour per variant (output x 0..42 ≈ canvas x 8..15, the handle).
    const at = async (variant: string) => pixel(rows.find((r) => r.productBaseVariant!.key === variant && r.sideKey === "left-panel" && r.view.key === "mug-front")!.fileId!, 20, 128);
    const [white, black, navy] = [await at("white"), await at("black"), await at("navy")];
    expect(white[0]).toBeGreaterThan(200);
    expect(black[0]).toBeLessThan(60);
    expect(navy[2]).toBeGreaterThan(navy[0]); // blue-ish
  });

  it("renders personalized mockups from normalized sample inputs, separate from plain ones", async () => {
    const p = await pilot();
    await request(p, { variantKeys: ["white"], viewKeys: ["mug-front"] });
    const personal = await request(p, { variantKeys: ["white"], viewKeys: ["mug-front"], sample: { name: "  maya " } });
    expect(personal.created).toBe(2);
    expect(personal.rows[0].sampleInputs).toEqual({ name: "MAYA" });
    await runDueJobs();
    const rows = await h.client.generatedMockup.findMany({ where: { sideKey: "left-panel" }, include: { file: true } });
    expect(rows).toHaveLength(2);
    expect(rows[0].file!.sha256).not.toBe(rows[1].file!.sha256);
    // Same sample, different spelling: same rows.
    expect(await request(p, { variantKeys: ["white"], viewKeys: ["mug-front"], sample: { name: "MAYA" } })).toMatchObject({ created: 0, reused: 2 });
    await expect(request(p, { sample: { name: "😀" } })).rejects.toThrow(/Sample personalization rejected/);
  });

  it("deduplicates repeated requests: same rows and jobs while pending, reuse when done, nothing re-rendered", async () => {
    const p = await pilot();
    const a = await request(p);
    const b = await request(p);
    expect(b).toMatchObject({ created: 0, inProgress: 12 });
    expect(b.rows.map((r) => r.id)).toEqual(a.rows.map((r) => r.id));
    expect(await h.client.job.count()).toBe(2);
    await runDueJobs();
    const before = await h.client.generatedMockup.findMany({ orderBy: { id: "asc" } });
    const c = await request(p);
    expect(c).toMatchObject({ created: 0, reused: 12, jobs: [] });
    expect(await h.client.job.count({ where: { status: "queued" } })).toBe(0);
    expect(await h.client.generatedMockup.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  });

  it("gives a new artwork version, template version or variant its own renders and leaves the old ones alone", async () => {
    const p = await pilot();
    await request(p, { variantKeys: ["white"] });
    await runDueJobs();
    const old = await h.client.generatedMockup.findMany({ orderBy: { id: "asc" } });

    const v2 = await artworkVersion(p.artwork.id, p.base.id, p.profile.id, 2, [0, 160, 0]);
    const art = await requestMockups({ shop: SHOP, artworkVersionId: v2.version.id, mockupTemplateId: p.template.id, variantKeys: ["white"] });
    expect(art.created).toBe(4);
    const t2 = await mockupTemplate(p.base.id, 2, { output: { size: 256, format: "jpeg", quality: 80 } });
    const tpl = await requestMockups({ shop: SHOP, artworkVersionId: p.v1.version.id, mockupTemplateId: t2.id, variantKeys: ["white"] });
    expect(tpl.created).toBe(4);
    const variant = await request(p, { variantKeys: ["black"] });
    expect(variant.created).toBe(4);
    const hashes = [...art.rows, ...tpl.rows, ...variant.rows].map((r) => r.inputHash);
    expect(new Set([...hashes, ...old.map((r) => r.inputHash)]).size).toBe(16);

    await runDueJobs();
    expect(await h.client.generatedMockup.findMany({ where: { id: { in: old.map((r) => r.id) } }, orderBy: { id: "asc" } })).toEqual(old);
    const green = await h.client.generatedMockup.findFirstOrThrow({ where: { artworkVersionId: v2.version.id, sideKey: "left-panel" } });
    const [r, g] = await pixel(green.fileId!, 128, 128);
    expect(g).toBeGreaterThan(r); // the new artwork, not the old red one
  });

  it("refuses unapproved or unlocked sources, other product categories and mismatched templates", async () => {
    const p = await pilot();
    const draft = await h.client.artworkVersion.create({ data: { artworkId: p.artwork.id, version: 3, productBaseId: p.base.id, artworkType: "panel_set" } });
    await expect(requestMockups({ shop: SHOP, artworkVersionId: draft.id, mockupTemplateId: p.template.id })).rejects.toThrow(/approved/);
    const draftTemplate = await h.client.mockupTemplate.create({ data: { shop: SHOP, productBaseId: p.base.id, key: "other", version: 1, name: "draft" } });
    await expect(request(p, { mockupTemplateId: draftTemplate.id })).rejects.toThrow(/mockup template version must be active/);
    await expect(requestMockups({ shop: "other.myshopify.com", artworkVersionId: p.v1.version.id, mockupTemplateId: p.template.id })).rejects.toThrow(/not found/);
    await expect(request(p, { variantKeys: ["red"] })).rejects.toThrow(/Unknown or disabled variants/);

    const tee = await h.client.productBase.create({ data: { shop: SHOP, key: "tee", version: 1, category: "tshirt", name: "Tee", supplier: "PD", supplierProductId: "1", productionTemplates: { create: [{ areaKey: "front", label: "Front", widthMm: "300", heightMm: "400", dpi: 150 }] } } });
    await h.client.productBase.update({ where: { id: tee.id }, data: { status: "active", lockedAt: new Date() } });
    const teeArt = await h.client.artworkVersion.create({ data: { artworkId: p.artwork.id, version: 4, productBaseId: tee.id, artworkType: "placed_graphic" } });
    await h.client.artworkVersion.update({ where: { id: teeArt.id }, data: { status: "approved", lockedAt: new Date() } });
    await expect(requestMockups({ shop: SHOP, artworkVersionId: teeArt.id, mockupTemplateId: p.template.id })).rejects.toThrow(MockupRequestError);
    await expect(requestMockups({ shop: SHOP, artworkVersionId: teeArt.id, mockupTemplateId: p.template.id })).rejects.toThrow(/not supported yet/);
    expect(await h.client.generatedMockup.count()).toBe(0);
  });
});

describe("mockup job safety", () => {
  it("retries after an interrupted upload: failed rows render again, finished rows are not redone", async () => {
    const p = await pilot();
    const real: StorageBackend = new LocalDiskStorage(STORAGE_DIR);
    let puts = 0;
    const flaky: StorageBackend = {
      name: "local",
      get: (k) => real.get(k),
      delete: (k) => real.delete(k),
      put: async (k, b, t) => {
        puts++;
        if (puts === 2) throw new Error("connection reset during upload");
        return real.put(k, b, t);
      },
    };
    setStorage(flaky);
    try {
      await request(p, { viewKeys: ["mug-front"] });
      await runDueJobs();
      const job = await h.client.job.findFirstOrThrow();
      expect(job).toMatchObject({ status: "queued", attempts: 1 });
      expect(job.lastError).toMatch(/1 of 6 mockups failed: connection reset/);
      const failed = await h.client.generatedMockup.findMany({ where: { status: "failed" } });
      expect(failed).toHaveLength(1);
      const done = await h.client.generatedMockup.findMany({ where: { status: "done" }, orderBy: { id: "asc" } });
      expect(done).toHaveLength(5);
      // The interrupted upload left no file record behind.
      expect(await h.client.storedFile.count({ where: { kind: "studio_mockup_render" } })).toBe(new Set(done.map((d) => d.fileId)).size);

      await retryNow();
      expect(await h.client.job.findFirstOrThrow()).toMatchObject({ status: "done", attempts: 2 });
      expect(await h.client.generatedMockup.count({ where: { status: "done" } })).toBe(6);
      // The five finished rows kept their first render.
      expect(await h.client.generatedMockup.findMany({ where: { id: { in: done.map((d) => d.id) } }, orderBy: { id: "asc" } })).toEqual(done);
    } finally {
      setStorage(real);
    }
  });

  it("fails without writing anything when a source asset no longer matches its checksum", async () => {
    const p = await pilot();
    const bg = await h.client.mockupViewAsset.findFirstOrThrow({ where: { assetKey: "background.png" }, include: { file: true } });
    await storage().put(bg.file.storageKey, await png(W, H, 3, () => [0, 0, 0]), "image/png");
    await request(p, { viewKeys: ["mug-front"], variantKeys: ["white"] });
    await runDueJobs();
    const rows = await h.client.generatedMockup.findMany();
    expect(rows.every((r) => r.status === "failed" && /background\.png checksum mismatch/.test(r.error ?? ""))).toBe(true);
    expect(await h.client.storedFile.count({ where: { kind: "studio_mockup_render" } })).toBe(0);

    // Same for a tampered artwork master.
    await storage().put(bg.file.storageKey, (await viewAssets())["background.png"], "image/png");
    await storage().put(p.v1.file.storageKey, await png(10, 10, 4, () => [1, 2, 3, 255]), "image/png");
    await retryNow();
    expect((await h.client.generatedMockup.findFirstOrThrow()).error).toMatch(/Artwork master wrap checksum mismatch/);
  });

  it("lets concurrent workers render each mockup exactly once", async () => {
    const p = await pilot();
    const req = await request(p, { viewKeys: ["mug-front"] });
    const ids = req.rows.map((r) => r.id);
    const [a, b] = await Promise.all([renderMockupJob(SHOP, { ids }), renderMockupJob(SHOP, { ids })]);
    expect(a.rendered + b.rendered).toBe(6);
    expect(a.claimed + b.claimed).toBe(6);
    expect(await h.client.generatedMockup.count({ where: { status: "done" } })).toBe(6);
    // Every stored render is referenced; nothing was written twice.
    const files = await h.client.storedFile.findMany({ where: { kind: "studio_mockup_render" } });
    const used = new Set((await h.client.generatedMockup.findMany()).map((r) => r.fileId));
    expect(files.every((f) => used.has(f.id))).toBe(true);
  });

  it("takes over a mockup whose worker died, but never one that is being rendered", async () => {
    const p = await pilot();
    const req = await request(p, { viewKeys: ["mug-front"], variantKeys: ["white"] });
    const [stale, live] = req.rows;
    await h.client.generatedMockup.update({ where: { id: live.id }, data: { status: "rendering" } });
    await h.client.$executeRaw`UPDATE "GeneratedMockup" SET status = 'rendering', "updatedAt" = now() - interval '1 hour' WHERE id = ${stale.id}`;
    const stats = await renderMockupJob(SHOP, { ids: [stale.id, live.id] });
    expect(stats).toMatchObject({ claimed: 1, rendered: 1, skipped: 1 });
    expect((await h.client.generatedMockup.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe("done");
    expect((await h.client.generatedMockup.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("rendering");
  });
});

describe("mockups vs production artifacts", () => {
  it("keeps mockups out of print files and leaves the approved artwork untouched", async () => {
    const p = await pilot();
    await request(p);
    await runDueJobs();
    const render = await h.client.storedFile.findFirstOrThrow({ where: { kind: "studio_mockup_render" } });
    // A mockup can't be a print master ...
    expect(() => compileTemplateConfig({
      shop: SHOP,
      productionTemplates: [{ areaKey: "wrap", label: "Wrap", widthMm: 100, heightMm: 50, dpi: 150, sortOrder: 0 }],
      layers: [{ areaKey: "wrap", key: "master", role: "master", fileId: render.id, file: render, x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, blendMode: "normal" }],
      profile: null,
    })).toThrow(StudioCompileError);
    // ... nor be read by the print job as artwork.
    await expect(loadStudioArtwork(SHOP, render.id, render.sha256)).rejects.toThrow(/not found/);
    // Mockups never belong to a design (production artifacts always do).
    expect(await h.client.storedFile.count({ where: { kind: "studio_mockup_render", designId: { not: null } } })).toBe(0);
    expect(await h.client.storedFile.count({ where: { kind: { in: ["print_png", "print_pdf", "mockup"] } } })).toBe(0);
    // The approved master is byte-identical after rendering.
    expect(sha((await readFileBytes(p.v1.file))!)).toBe(sha(p.v1.master));
  });

  it("refuses to write mockups anywhere but local storage or a verified development bucket", async () => {
    expect(mockupWriteTarget()).toEqual({ backend: "local" });
    const real = storage();
    setStorage({ name: "s3", get: real.get.bind(real), put: real.put.bind(real), delete: real.delete.bind(real) });
    try {
      expect(() => mockupWriteTarget({ S3_BUCKET: "typetees-production-files", STUDIO_MOCKUP_DEV_BUCKET: "typetees-production-files" })).toThrow(/production/);
      expect(() => mockupWriteTarget({ S3_BUCKET: "typetees-dev-files" })).toThrow(/not verified/);
      expect(() => mockupWriteTarget({ S3_BUCKET: "typetees-dev-files", STUDIO_MOCKUP_DEV_BUCKET: "typetees-other" })).toThrow(/not verified/);
      expect(mockupWriteTarget({ S3_BUCKET: "typetees-dev-files", STUDIO_MOCKUP_DEV_BUCKET: "typetees-dev-files", S3_PREFIX: "dev/" })).toEqual({ backend: "s3", bucket: "typetees-dev-files", prefix: "dev/" });

      // The job stops before rendering or writing.
      process.env.S3_BUCKET = "typetees-production-files";
      const p = await pilot();
      await request(p, { viewKeys: ["mug-front"], variantKeys: ["white"] });
      await runDueJobs();
      expect((await h.client.generatedMockup.findFirstOrThrow()).error).toMatch(/looks like production/);
      expect(await h.client.storedFile.count({ where: { kind: "studio_mockup_render" } })).toBe(0);
    } finally {
      delete process.env.S3_BUCKET;
      setStorage(real);
    }
  });
});
