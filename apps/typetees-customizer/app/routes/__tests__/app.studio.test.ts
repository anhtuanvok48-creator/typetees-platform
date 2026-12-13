// Milestone 5: the minimal Studio admin (dev only, behind STUDIO_ENABLED).
// The ceramic mug import runs against a small synthetic template package on
// disk; the real catalog supplies the base and zones.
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
import { loader as appLoader } from "../app";
import { loader as queueLoader } from "../app.queue";
import { importMugPilot, mugImportSources, studioEnabled } from "../../models/studio-admin.server";
import { runDueJobs } from "../../worker.server";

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

  it("labels mockup jobs on the queue page", async () => {
    const { artwork, version } = await imported();
    await act(artwork.id, { intent: "approve", versionId: version.id });
    const template = await h.client.mockupTemplate.findFirstOrThrow();
    await act(artwork.id, { intent: "render", versionId: version.id, templateId: template.id, variant: "white", view: "mug-view-1" });
    const res = await queueLoader(routeArgs(get("/app/queue")));
    expect(res.jobs[0]).toMatchObject({ type: "render_mockup", typeLabel: "Mockups" });
  });
});
