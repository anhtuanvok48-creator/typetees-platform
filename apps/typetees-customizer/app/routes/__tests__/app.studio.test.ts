// Milestone 5: the minimal Studio admin (dev only, behind STUDIO_ENABLED).
// The ceramic mug import runs against a small synthetic template package on
// disk; the real catalog supplies the base and zones.
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { h, routeArgs, setupHarness, SHOP } from "../../test/harness";
import { UV_SCALE } from "../../studio/mockup/raster";
import { sampleView } from "../../studio/mockup/test-fixtures";
import { action as overviewAction, loader as overviewLoader } from "../app.studio._index";
import { action as artworkAction, loader as artworkLoader } from "../app.studio.artworks.$id";
import { action as baseAction, loader as baseLoader } from "../app.studio.bases.$id";
import { loader as appLoader } from "../app";
import { loader as queueLoader } from "../app.queue";
import { artworkKeyFrom, createArtwork, createArtworkVersion, importMugPilot, mugImportSources, studioEnabled } from "../../models/studio-admin.server";
import { runDueJobs } from "../../worker.server";
import { readFileBytes } from "../../models/files.server";

setupHarness();

const W = 64, H = 48;
let SRC: string;
let TEMPLATES: string;
let MASTER: string;

async function png(width: number, height: number, channels: 1 | 3 | 4, fill: (x: number, y: number) => number[]) {
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fill(x, y), (y * width + x) * channels);
  return sharp(data, { raw: { width, height, channels } }).png().toBuffer();
}

beforeAll(async () => {
  SRC = mkdtempSync(path.join(tmpdir(), "tt-studio-src-"));
  TEMPLATES = path.join(SRC, "template-package");
  const uv = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      uv.writeUInt16LE(Math.round(((x + 0.5) / 32) * UV_SCALE), (y * 32 + x) * 4);
      uv.writeUInt16LE(Math.round(((y + 0.5) / 32) * UV_SCALE), (y * 32 + x) * 4 + 2);
    }
  const assets: Record<string, Buffer> = {
    "background.png": await png(W, H, 3, () => [235, 235, 235]),
    "highlights.png": await png(W, H, 4, () => [0, 0, 0, 0]),
    "fill-handle.png": await png(W, H, 1, (x) => [x >= 8 && x < 16 ? 255 : 0]),
    "design-mask.png": await png(W, H, 1, () => [255]),
    "shading.png": await png(W, H, 4, () => [255, 255, 255, 255]),
    "uv.bin": uv,
  };
  for (const key of ["mug-view-1", "mug-view-2"]) {
    mkdirSync(path.join(TEMPLATES, key), { recursive: true });
    writeFileSync(path.join(TEMPLATES, key, "view.json"), JSON.stringify(sampleView({ key, label: key })));
    for (const [f, b] of Object.entries(assets)) writeFileSync(path.join(TEMPLATES, key, f), b);
  }
  MASTER = path.join(SRC, "wrap.png");
  writeFileSync(MASTER, await png(200, 86, 4, (x) => (x < 100 ? [255, 0, 0, 255] : [0, 0, 255, 255])));
});
afterAll(() => rmSync(SRC, { recursive: true, force: true }));

beforeEach(() => {
  process.env.STUDIO_ENABLED = "true";
  process.env.STUDIO_MUG_TEMPLATES_DIR = TEMPLATES;
  process.env.STUDIO_MUG_MASTER = MASTER;
});
afterEach(() => {
  delete process.env.STUDIO_ENABLED;
  delete process.env.STUDIO_MUG_TEMPLATES_DIR;
  delete process.env.STUDIO_MUG_MASTER;
});

const get = (p: string) => new Request(`https://app.test${p}`);
function post(p: string, fields: Record<string, string | string[]>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x);
  return new Request(`https://app.test${p}`, { method: "POST", body });
}
const importMug = () => overviewAction(routeArgs(post("/app/studio", { intent: "import-mug" })));
const detail = (id: string, q = "") => artworkLoader(routeArgs(get(`/app/studio/artworks/${id}${q}`), { id }));
const act = (id: string, fields: Record<string, string | string[]>) => artworkAction(routeArgs(post(`/app/studio/artworks/${id}`, fields), { id }));

async function drain() {
  for (let i = 0; i < 10; i++) {
    await h.client.job.updateMany({ where: { status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
    const before = await h.client.job.count({ where: { status: "queued" } });
    if (!before) return;
    await runDueJobs();
  }
}

describe("Studio admin flag", () => {
  it("is off unless STUDIO_ENABLED=true: no nav link, every Studio route 404s", async () => {
    delete process.env.STUDIO_ENABLED;
    expect(studioEnabled()).toBe(false);
    expect((await appLoader(routeArgs(get("/app")))).studio).toBe(false);
    for (const call of [
      () => overviewLoader(routeArgs(get("/app/studio"))),
      () => importMug(),
      () => detail("x"),
      () => act("x", { intent: "approve", versionId: "y" }),
    ]) {
      const res = await call().then(() => null, (e) => e);
      expect(res).toBeInstanceOf(Response);
      expect((res as Response).status).toBe(404);
    }
    expect(await h.client.productBase.count()).toBe(0);

    process.env.STUDIO_ENABLED = "true";
    expect((await appLoader(routeArgs(get("/app")))).studio).toBe(true);
  });

  it("resolves the import sources from the repo by default, overridable by env", () => {
    const s = mugImportSources({}, "/repo/apps/typetees-customizer");
    expect(s.templatesDir).toBe("/repo/brand/mockup-assets/ceramic-mug/mockups-design-glossy-white-ceramic-mug/template-package");
    expect(s.masterPath).toBe("/repo/docs/product-launch/design/3-mug/production/wrap.png");
    expect(mugImportSources({ STUDIO_MUG_TEMPLATES_DIR: "/t", STUDIO_MUG_MASTER: "/m.png" }).templatesDir).toBe("/t");
  });
});

describe("ceramic mug import", () => {
  it("creates locked base, profile and template plus a DRAFT artwork, once", async () => {
    const masterBefore = readFileSync(MASTER);
    const first = await importMug();
    expect(first).toMatchObject({ ok: true, message: expect.stringContaining("Imported the ceramic mug") });

    const base = await h.client.productBase.findFirstOrThrow({ include: { variants: { orderBy: { sortOrder: "asc" } }, productionTemplates: true } });
    expect(base).toMatchObject({ shop: SHOP, key: "mug-11oz-two-tone", category: "mug", status: "active" });
    expect(base.lockedAt).not.toBeNull();
    expect(base.variants.map((v) => v.key)).toEqual(["white", "black", "navy"]);
    expect(base.productionTemplates[0]).toMatchObject({ areaKey: "wrap", dpi: 500, wraps: true });
    const profile = await h.client.customizationProfile.findFirstOrThrow({ include: { zones: true } });
    expect(profile.status).toBe("active");
    expect(profile.zones.map((z) => z.key).sort()).toEqual(["mood", "name"]);
    const template = await h.client.mockupTemplate.findFirstOrThrow({ include: { views: { include: { assets: true } } } });
    expect(template).toMatchObject({ status: "active", version: 1 });
    expect(template.views.map((v) => v.key).sort()).toEqual(["mug-view-1", "mug-view-2"]);
    expect(template.views[0].assets).toHaveLength(6);
    const version = await h.client.artworkVersion.findFirstOrThrow({ include: { layers: { include: { file: true } } } });
    expect(version).toMatchObject({ status: "draft", lockedAt: null });
    expect(version.layers[0].file).toMatchObject({ kind: "studio_artwork", width: 200, height: 86 });

    const files = await h.client.storedFile.count();
    const again = await importMug();
    expect(again).toMatchObject({ ok: true, message: "The ceramic mug is already imported. Nothing changed." });
    expect(await h.client.storedFile.count()).toBe(files);
    expect(await h.client.productBase.count()).toBe(1);
    expect(await h.client.artworkVersion.count()).toBe(1);
    // Source files are only read.
    expect(readFileSync(MASTER).equals(masterBefore)).toBe(true);
  });

  it("reports missing source files without creating anything", async () => {
    process.env.STUDIO_MUG_TEMPLATES_DIR = path.join(SRC, "nope");
    expect(await importMug()).toMatchObject({ ok: false, message: expect.stringContaining("Mug template package not found") });
    process.env.STUDIO_MUG_MASTER = path.join(SRC, "nope.png");
    expect(await importMug()).toMatchObject({ ok: false, message: expect.stringContaining("Artwork master not found") });
    expect(await h.client.productBase.count()).toBe(0);
  });

  it("lists bases, artworks and templates of the shop only", async () => {
    await importMug();
    await importMugPilot({ shop: "other.myshopify.com", templatesDir: TEMPLATES, masterPath: MASTER });
    const res = await overviewLoader(routeArgs(get("/app/studio")));
    expect(res.bases).toHaveLength(1);
    expect(res.bases[0]).toMatchObject({ key: "mug-11oz-two-tone", status: "active", locked: true, variants: ["white", "black", "navy"] });
    expect(res.artworks).toHaveLength(1);
    expect(res.artworks[0].versions[0]).toMatchObject({ version: 1, status: "draft", locked: false, mockups: 0 });
    expect(res.templates[0]).toMatchObject({ version: 1, locked: true, views: ["mug-view-1", "mug-view-2"] });
  });
});

describe("artwork page", () => {
  async function imported() {
    await importMug();
    const artwork = await h.client.artwork.findFirstOrThrow({ where: { shop: SHOP } });
    const version = await h.client.artworkVersion.findFirstOrThrow({ where: { artworkId: artwork.id } });
    return { artwork, version };
  }

  it("refuses to render a draft, then approves and locks it once", async () => {
    const { artwork, version } = await imported();
    const page = await detail(artwork.id);
    expect(page.selected).toMatchObject({ version: 1, status: "draft", locked: false, variants: ["white", "black", "navy"] });
    expect(page.selected!.masters[0].url).toMatch(/^https:\/\/app\.test\/files\//);
    expect(page.selected!.zones.map((z) => z.id).sort()).toEqual(["mood", "name"]);

    const template = await h.client.mockupTemplate.findFirstOrThrow();
    const refused = await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: "white", view: "mug-view-1" });
    expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/approved/i) });
    expect(await h.client.generatedMockup.count()).toBe(0);

    expect(await act(artwork.id, { intent: "approve", versionId: version.id })).toEqual({ ok: true, message: "Version approved and locked. It can't be edited any more." });
    const locked = await h.client.artworkVersion.findUniqueOrThrow({ where: { id: version.id } });
    expect(locked.status).toBe("approved");
    expect(locked.lockedAt).not.toBeNull();
    expect(await act(artwork.id, { intent: "approve", versionId: version.id })).toEqual({ ok: true, message: "This version was already approved." });
  });

  it("renders the picked colours and views in the background and shows them in the gallery", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const template = await h.client.mockupTemplate.findFirstOrThrow();

    const res = await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: ["white", "navy"], view: ["mug-view-1"] });
    expect(res).toEqual({ ok: true, message: "4 mockups: 4 new. 1 background job started." });
    let page = await detail(artwork.id);
    expect(page.counts.queued).toBe(4);
    expect(page.mockups.every((m) => m.url === null)).toBe(true);

    await drain();
    page = await detail(artwork.id);
    expect(page.counts.done).toBe(4);
    expect(page.mockups.map((m) => `${m.view}/${m.side}/${m.variant}`)).toEqual([
      "mug-view-1/left-panel/white", "mug-view-1/left-panel/navy", "mug-view-1/right-panel/white", "mug-view-1/right-panel/navy",
    ]);
    for (const m of page.mockups) {
      expect(m).toMatchObject({ status: "done", width: 256, height: 256 });
      expect(m.url).toMatch(/^https:\/\/app\.test\/files\/.+\?exp=\d+&sig=/);
    }

    // Same request again: everything reused, no job.
    expect(await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: ["white", "navy"], view: ["mug-view-1"] })).toEqual({ ok: true, message: "4 mockups: 4 already rendered (reused)." });
    expect(await h.client.job.count({ where: { status: "queued" } })).toBe(0);
  });

  it("renders a sample personalization, and rejects an invalid one", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const template = await h.client.mockupTemplate.findFirstOrThrow();
    const base = { intent: "render", versionId: version.id, templateId: template.id, variant: "white", view: "mug-view-1" };

    const bad = await act(artwork.id, { ...base, "sample.mood": "NOT AN OPTION" });
    expect(bad).toMatchObject({ ok: false });
    expect(await h.client.generatedMockup.count()).toBe(0);

    expect(await act(artwork.id, { ...base, "sample.mood": "POWERED BY COFFEE", "sample.name": "maya" })).toMatchObject({ ok: true, message: "2 mockups: 2 new. 1 background job started." });
    await drain();
    const page = await detail(artwork.id);
    expect(page.mockups.map((m) => [m.status, m.sample])).toEqual([
      ["done", "POWERED BY COFFEE · MAYA"],
      ["done", "POWERED BY COFFEE · MAYA"],
    ]);
  });

  it("validates the form and refuses versions of other artworks or shops", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const template = await h.client.mockupTemplate.findFirstOrThrow();
    expect(await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, view: "mug-view-1" })).toEqual({ ok: false, message: "Pick at least one colour." });
    expect(await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: "white" })).toEqual({ ok: false, message: "Pick at least one view." });
    expect(await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: "green", view: "mug-view-1" })).toMatchObject({ ok: false, message: expect.stringContaining("Unknown or disabled variants: green") });
    expect(await act(artwork.id, { intent: "nope", versionId: version.id })).toEqual({ ok: false, message: "Unknown action" });

    const other = await importMugPilot({ shop: "other.myshopify.com", templatesDir: TEMPLATES, masterPath: MASTER });
    expect(await act(artwork.id, { intent: "approve", versionId: other.version.id })).toEqual({ ok: false, message: "Artwork version not found." });
    expect(await act(other.artwork.id, { intent: "approve", versionId: other.version.id })).toEqual({ ok: false, message: "Artwork version not found." });
    const notFound = await detail(other.artwork.id).then(() => null, (e) => e);
    expect((notFound as Response).status).toBe(404);
    expect((await h.client.artworkVersion.findUniqueOrThrow({ where: { id: other.version.id } })).status).toBe("draft");
  });

  it("queues failed mockups again with Retry failed", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const template = await h.client.mockupTemplate.findFirstOrThrow();
    await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: ["white", "black"], view: "mug-view-2" });
    await drain();
    // Two rows failed for good (e.g. after the job ran out of attempts).
    const rows = await h.client.generatedMockup.findMany({ orderBy: { id: "asc" } });
    await h.client.generatedMockup.updateMany({ where: { id: { in: rows.slice(0, 2).map((r) => r.id) } }, data: { status: "failed", error: "connection reset", fileId: null } });

    let page = await detail(artwork.id);
    expect(page.counts).toMatchObject({ done: 2, failed: 2 });
    expect(page.mockups.filter((m) => m.status === "failed").every((m) => m.error === "connection reset" && m.url === null)).toBe(true);

    expect(await act(artwork.id, { intent: "retry", versionId: version.id })).toEqual({ ok: true, message: "2 failed mockups queued again." });
    await drain();
    page = await detail(artwork.id);
    expect(page.counts).toMatchObject({ done: 4 });
    expect(page.counts.failed ?? 0).toBe(0);
    expect(await act(artwork.id, { intent: "retry", versionId: version.id })).toEqual({ ok: true, message: "No failed mockups." });
  });

  const solid = (w: number, h: number, r = 30) => sharp({ create: { width: w, height: h, channels: 4, background: { r, g: 90, b: 230, alpha: 1 } } }).png().toBuffer();

  it("creates the next draft version from a new print master, with the same base and profile", async () => {
    const { artwork, version } = await imported();
    const upload = (fields: Record<string, string>, files: Record<string, Buffer>) => {
      const body = new FormData();
      for (const [k, v] of Object.entries(fields)) body.append(k, v);
      for (const [k, b] of Object.entries(files)) body.append(k, new File([new Uint8Array(b)], "wrap.png", { type: "image/png" }));
      return artworkAction(routeArgs(new Request(`https://app.test/app/studio/artworks/${artwork.id}`, { method: "POST", body }), { id: artwork.id }));
    };
    const v2png = await solid(4429, 1897);

    // A draft blocks a new version; the page says so.
    expect((await detail(artwork.id)).newVersion).toEqual({ from: 1, next: 2, draft: 1, areas: [{ areaKey: "wrap", width: 200, height: 86 }] });
    expect(await upload({ intent: "new-version" }, { "master.wrap": v2png })).toEqual({ ok: false, message: "v1 is still a draft. Approve it before creating another version." });
    await act(artwork.id, { intent: "approve", versionId: version.id });

    expect(await upload({ intent: "new-version" }, {})).toEqual({ ok: false, message: "Choose the new print master (PNG)." });
    expect(await upload({ intent: "new-version" }, { "master.wrap": await solid(2000, 857) })).toEqual({
      ok: false,
      message: "The wrap file is too small to print sharply: at least 2657×1138 px (300 dpi), best 4429×1897 px; this file is 2000×857 px.",
    });
    expect(await upload({ intent: "new-version" }, { "master.wrap": await solid(3000, 3000) })).toEqual({
      ok: false,
      message: "The wrap file must have the print area's proportions, 4429×1897 px (2.33:1); this file is 3000×3000 px.",
    });
    expect(await upload({ intent: "new-version" }, { "master.wrap": Buffer.from("GIF89a not really") })).toEqual({ ok: false, message: "The wrap file isn't a readable image." });
    expect(await upload({ intent: "new-version" }, { "master.sleeve": v2png })).toEqual({ ok: false, message: "No print area named sleeve." });
    expect(await h.client.artworkVersion.count()).toBe(1);

    const res = (await upload({ intent: "new-version", notes: "  Brighter green  " }, { "master.wrap": v2png })) as unknown as Response;
    expect(res.status).toBe(302);
    const v2 = await h.client.artworkVersion.findFirstOrThrow({ where: { artworkId: artwork.id, version: 2 }, include: { layers: { include: { file: true } } } });
    expect(res.headers.get("location")).toBe(`/app/studio/artworks/${artwork.id}?version=${v2.id}`);
    const v1 = await h.client.artworkVersion.findUniqueOrThrow({ where: { id: version.id } });
    expect(v2).toMatchObject({ status: "draft", lockedAt: null, notes: "Brighter green", productBaseId: v1.productBaseId, customizationProfileId: v1.customizationProfileId, artworkType: v1.artworkType });
    // An exact-size PNG is kept byte for byte.
    expect(v2.layers.map((l) => [l.areaKey, l.role, l.file.kind, l.file.width, l.file.height, l.file.sha256])).toEqual([
      ["wrap", "master", "studio_artwork", 4429, 1897, createHash("sha256").update(v2png).digest("hex")],
    ]);
    expect(v1).toMatchObject({ status: "approved" });

    // The new draft goes through the normal approve step; the same file again is refused.
    const page = await detail(artwork.id, `?version=${v2.id}`);
    expect(page.selected).toMatchObject({ version: 2, status: "draft" });
    expect(page.newVersion).toMatchObject({ from: 2, next: 3, draft: 2 });
    expect(await act(artwork.id, { intent: "approve", versionId: v2.id })).toMatchObject({ ok: true });
    expect(await upload({ intent: "new-version" }, { "master.wrap": v2png })).toEqual({ ok: false, message: "Upload a new print master: this is the same artwork as v2." });
  });

  it("scales an AI image at 21:9 (JPG, 2K) to the exact master size", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const jpg = await sharp({ create: { width: 3168, height: 1358, channels: 3, background: { r: 200, g: 40, b: 40 } } }).jpeg().toBuffer();
    const created = await createArtworkVersion(SHOP, artwork.id, { masters: { wrap: jpg } });
    const layer = await h.client.artworkLayer.findFirstOrThrow({ where: { artworkVersionId: created.id }, include: { file: true } });
    expect(layer.file).toMatchObject({ width: 4429, height: 1897, mimeType: "image/png" });
    const meta = await sharp(Buffer.from((await readFileBytes(layer.file)) as Uint8Array)).metadata();
    expect(meta).toMatchObject({ format: "png", width: 4429, height: 1897, density: 500 });
  });

  it("creates a new artwork with a draft v1 on the latest locked base, for the script", async () => {
    await importMug();
    const master = await solid(4429, 1897);
    const err = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

    expect(artworkKeyFrom("  Cà phê Mom's Mug! ")).toBe("ca-phe-mom-s-mug");
    expect(await err(createArtwork(SHOP, { title: "Cat Mom", baseKey: "mug-11oz-two-tone", masters: {} }))).toBe("A wrap master is required.");
    expect(await err(createArtwork(SHOP, { title: "Cat Mom", baseKey: "tote", masters: { wrap: master } }))).toBe('No active, locked product base "tote".');
    expect(await err(createArtwork(SHOP, { title: "Cat Mom", baseKey: "mug-11oz-two-tone", profileKey: "nope", masters: { wrap: master } }))).toBe('No active, locked personalization profile "nope".');
    expect(await err(createArtwork(SHOP, { title: "Daily", key: "daily-mood-club-mug", baseKey: "mug-11oz-two-tone", masters: { wrap: master } }))).toMatch(/already exists/);
    expect(await err(createArtwork(SHOP, { title: "Cat Mom", baseKey: "mug-11oz-two-tone", artworkType: "poster", masters: { wrap: master } }))).toMatch(/Artwork type must be one of/);
    expect(await err(createArtwork(SHOP, { title: "Cat Mom", baseKey: "mug-11oz-two-tone", masters: { wrap: await solid(200, 86) } }))).toMatch(/too small to print sharply/);
    expect(await h.client.artwork.count()).toBe(1);

    const created = await createArtwork(SHOP, { title: "Cat Mom Mug", baseKey: "mug-11oz-two-tone", masters: { wrap: master }, notes: "first", createdBy: "script" });
    expect(created).toMatchObject({ key: "cat-mom-mug", title: "Cat Mom Mug", status: "active" });
    const v1 = await h.client.artworkVersion.findFirstOrThrow({ where: { artworkId: created.id }, include: { layers: { include: { file: true } }, productBase: true } });
    expect(v1).toMatchObject({ version: 1, status: "draft", customizationProfileId: null, artworkType: "panel_set", notes: "first", createdBy: "script", productBase: { key: "mug-11oz-two-tone" } });
    expect(v1.layers.map((l) => [l.areaKey, l.role, l.file.width, l.file.height])).toEqual([["wrap", "master", 4429, 1897]]);

    const withProfile = await createArtwork(SHOP, { title: "Name Mug", baseKey: "mug-11oz-two-tone", profileKey: "mood-name", masters: { wrap: master } });
    const profiled = await h.client.artworkVersion.findFirstOrThrow({ where: { artworkId: withProfile.id }, include: { customizationProfile: true } });
    expect(profiled.customizationProfile?.key).toBe("mood-name");

    // It then goes through the normal page flow.
    expect(await act(created.id, { intent: "approve", versionId: v1.id })).toMatchObject({ ok: true });
  });

  it("labels mockup jobs on the queue page", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const template = await h.client.mockupTemplate.findFirstOrThrow();
    await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: "white", view: "mug-view-1" });
    const res = await queueLoader(routeArgs(get("/app/queue")));
    expect(res.jobs[0]).toMatchObject({ type: "render_mockup", typeLabel: "Mockups" });
  });
});

describe("product base page", () => {
  const solid = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 10, g: 120, b: 60, alpha: 1 } } }).png().toBuffer();
  const page = (id: string, q = "") => baseLoader(routeArgs(get(`/app/studio/bases/${id}${q}`), { id }));
  const create = (id: string, fields: Record<string, string>, master?: Buffer) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    if (master) body.append("master.wrap", new File([new Uint8Array(master)], "art.png", { type: "image/png" }));
    return baseAction(routeArgs(new Request(`https://app.test/app/studio/bases/${id}`, { method: "POST", body }), { id }));
  };

  it("shows the design spec, with or without a personalization profile", async () => {
    await importMug();
    const base = await h.client.productBase.findFirstOrThrow();
    const plain = await page(base.id);
    expect(plain.profileKey).toBeNull();
    expect(plain.profiles.map((p) => p.key)).toEqual(["mood-name"]);
    expect(plain.areas[0]).toMatchObject({ areaKey: "wrap", px: { width: 4429, height: 1897 }, minPx: { width: 2657, height: 1138 }, ai: { name: "21:9" } });
    expect(plain.markdown).toContain("## Personalization\n\nNone");
    expect(plain.files).toEqual({ md: "design-spec-mug-11oz-two-tone-v1.md", png: "design-spec-mug-11oz-two-tone-v1-guide.png" });
    expect(plain.artworks.map((a) => a.key)).toEqual(["daily-mood-club-mug"]);

    const withZones = await page(base.id, "?profile=mood-name");
    expect(withZones.profileKey).toBe("mood-name");
    expect(withZones.markdown).toContain("## Personalization zones (Mood + name)");
    expect(withZones.guideSvg).toContain("TODAY'S MOOD (KEEP EMPTY)");
    // An unknown profile falls back to none instead of failing.
    expect((await page(base.id, "?profile=nope")).profileKey).toBeNull();

    const other = await importMugPilot({ shop: "other.myshopify.com", templatesDir: TEMPLATES, masterPath: MASTER });
    const notFound = await page(other.base.id).then(() => null, (e) => e);
    expect((notFound as Response).status).toBe(404);
  });

  it("creates a draft artwork from an upload and opens it", async () => {
    await importMug();
    const base = await h.client.productBase.findFirstOrThrow();
    expect(await create(base.id, { intent: "new-artwork", title: "Cat Mom Mug" })).toEqual({ ok: false, message: "A wrap master is required." });
    expect(await create(base.id, { intent: "new-artwork", title: "" }, await solid(4429, 1897))).toEqual({ ok: false, message: "Give the artwork a title (up to 120 characters)." });
    expect(await create(base.id, { intent: "nope" })).toEqual({ ok: false, message: "Unknown action" });

    const res = (await create(base.id, { intent: "new-artwork", title: "Cat Mom Mug", profile: "", notes: "From Nano Banana" }, await solid(4429, 1897))) as unknown as Response;
    expect(res.status).toBe(302);
    const artwork = await h.client.artwork.findFirstOrThrow({ where: { key: "cat-mom-mug" }, include: { versions: true } });
    expect(res.headers.get("location")).toBe(`/app/studio/artworks/${artwork.id}`);
    expect(artwork.versions).toEqual([expect.objectContaining({ version: 1, status: "draft", customizationProfileId: null, notes: "From Nano Banana" })]);
    expect(await create(base.id, { intent: "new-artwork", title: "Cat Mom Mug" }, await solid(4429, 1897))).toMatchObject({ ok: false, message: expect.stringMatching(/already exists/) });
    expect((await page(base.id)).artworks.map((a) => a.key)).toEqual(["cat-mom-mug", "daily-mood-club-mug"]);
  });
});
