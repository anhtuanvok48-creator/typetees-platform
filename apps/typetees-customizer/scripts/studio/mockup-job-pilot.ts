/**
 * Typetees Studio, dev only (Milestone 4): run the real ceramic mug mockup
 * pilot through the render_mockup job queue, end to end, and measure it.
 *
 *   npm run studio:job-pilot -- --templates <mug template-package dir> --out <dir>
 *
 * Isolation (checked, nothing else is ever touched):
 *   - Database: a fresh in-memory PGlite server this script starts on a free
 *     local port (memory://), migrated with `prisma migrate deploy`, stopped at
 *     the end. Never the shared dev database or production.
 *   - Storage: local disk in <out>/storage. S3/R2 env is cleared, so no bucket
 *     can be reached.
 * Inputs (the approved master and the licensed template packages) are only
 * read; their checksums are compared before and after.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

for (const k of ["S3_BUCKET", "S3_ENDPOINT", "R2_ACCOUNT_ID", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_PREFIX", "STUDIO_MOCKUP_DEV_BUCKET"]) delete process.env[k];

// Bundled to node_modules/.cache, so the app folder is two levels up.
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = path.resolve(APP, "../..");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  throw new Error(`Missing --${name}`);
}

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function waitForPort(port: number) {
  for (let i = 0; i < 100; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const c = net.connect(port, "127.0.0.1", () => { c.end(); resolve(true); });
      c.on("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("PGlite server did not start");
}

const SHOP = "typetees-studio-pilot.myshopify.com";
const VARIANTS = [
  { key: "white", supplierVariantCode: "PILOT-WHITE", mockupColours: {} },
  { key: "black", supplierVariantCode: "JSI85I", mockupColours: { handle: "#1b1c1f", inside: "#1b1c1f" } },
  { key: "navy", supplierVariantCode: "OBKU2B", mockupColours: { handle: "#1f2b4a", inside: "#1f2b4a" } },
];
const SAMPLE = { mood: "POWERED BY COFFEE", name: "maya" };

async function main() {
  const templatesDir = path.resolve(arg("templates"));
  const outDir = path.resolve(arg("out"));
  rmSync(path.join(outDir, "storage"), { recursive: true, force: true });
  mkdirSync(path.join(outDir, "renders"), { recursive: true });

  // --- isolated database -----------------------------------------------------
  const port = await freePort();
  const pg: ChildProcess = spawn(path.join(APP, "node_modules/.bin/pglite-server"), ["--db=memory://", `--port=${port}`, "--max-connections=4"], { stdio: "ignore" });
  const stopDb = () => pg.kill("SIGTERM");
  process.on("exit", stopDb);
  await waitForPort(port);
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1`;
  process.env.DATABASE_URL = url;
  const migrate = spawnSync(path.join(APP, "node_modules/.bin/prisma"), ["migrate", "deploy"], { cwd: APP, env: { ...process.env, DATABASE_URL: url }, encoding: "utf8" });
  if (migrate.status !== 0) throw new Error(`migrate deploy failed: ${migrate.stderr}`);
  const target = { database: `in-memory PGlite (memory://) on 127.0.0.1:${port}, started by this script`, storage: `local disk ${path.join(outDir, "storage")}` };
  console.log(JSON.stringify(target));

  // App modules after DATABASE_URL is set (the Prisma client connects lazily).
  const { default: db } = await import("../../app/db.server");
  const { LocalDiskStorage, setStorage, storage } = await import("../../app/services/storage.server");
  const { storeStudioFile } = await import("../../app/models/files.server");
  const { requestMockups, viewConfigSha256, mockupWriteTarget, renderMockupJob } = await import("../../app/models/studio-mockups.server");
  const { claimNext, completeJob, failJob } = await import("../../app/models/jobs.server");
  const { parseMockupView, viewAssetKeys } = await import("../../app/studio/mockup/view");
  const { loadView, renderMockup } = await import("../../app/studio/mockup/render.server");
  const { PRODUCTS } = await import("../product-launch/catalog");
  const A = await import("../product-launch/art");

  const real: import("../../app/services/storage.server").StorageBackend = new LocalDiskStorage(path.join(outDir, "storage"));
  setStorage(real);
  console.log(JSON.stringify({ writeTarget: mockupWriteTarget() }));

  // --- memory sampling -------------------------------------------------------
  let peakRss = 0;
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 25);

  // --- inputs (read only) ----------------------------------------------------
  const masterPath = path.join(ROOT, "docs/product-launch/design/3-mug/production/wrap.png");
  const master = readFileSync(masterPath);
  const viewDirs = readdirSync(templatesDir).filter((d) => existsSync(path.join(templatesDir, d, "view.json"))).sort();
  const inputShas = (): Record<string, string> => {
    const out: Record<string, string> = { "wrap.png": sha(readFileSync(masterPath)) };
    for (const d of viewDirs) for (const f of readdirSync(path.join(templatesDir, d)).sort()) out[`${d}/${f}`] = sha(readFileSync(path.join(templatesDir, d, f)));
    return out;
  };
  const before = inputShas();

  // --- Studio rows -----------------------------------------------------------
  const tImport = performance.now();
  const mug = PRODUCTS.find((p) => p.key === "mug")!;
  const now = new Date();
  const base = await db.productBase.create({
    data: {
      shop: SHOP, key: "mug-11oz-two-tone", version: 1, category: "mug", name: mug.supplier.name, supplier: "PrintDoors", supplierProductId: String(mug.supplier.productId),
      variants: { create: VARIANTS.map((v, i) => ({ ...v, optionValues: [v.key], sortOrder: i })) },
      productionTemplates: { create: [{ areaKey: "wrap", label: "Mug wrap", widthMm: A.MUG_AREA.w.toFixed(2), heightMm: A.MUG_AREA.h.toFixed(2), dpi: mug.dpi, wraps: true }] },
    },
  });
  await db.productBase.update({ where: { id: base.id }, data: { status: "active", lockedAt: now } });
  const profile = await db.customizationProfile.create({
    data: { shop: SHOP, key: "mood-name", version: 1, name: "Mood + name", zones: { create: mug.zones.map((z, i) => ({ key: z.id, areaKey: z.areaId, kind: z.kind, sortOrder: i, definition: z as never })) } },
  });
  await db.customizationProfile.update({ where: { id: profile.id }, data: { status: "active", lockedAt: now } });
  const masterFile = (await storeStudioFile({ shop: SHOP, kind: "studio_artwork", bytes: master, mimeType: "image/png", sha256: sha(master), width: 4429, height: 1897 })).file;
  const artwork = await db.artwork.create({ data: { shop: SHOP, key: "daily-mood-club-mug", title: mug.title } });
  const version = await db.artworkVersion.create({
    data: { artworkId: artwork.id, version: 1, productBaseId: base.id, customizationProfileId: profile.id, artworkType: "panel_set", layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: masterFile.id }] } },
  });
  await db.artworkVersion.update({ where: { id: version.id }, data: { status: "approved", lockedAt: now } });
  const views = [];
  for (const [i, d] of viewDirs.entries()) {
    const config = JSON.parse(readFileSync(path.join(templatesDir, d, "view.json"), "utf8"));
    const view = parseMockupView(config);
    const assets = [];
    for (const key of viewAssetKeys(view)) {
      const bytes = readFileSync(path.join(templatesDir, d, key));
      const mimeType = key.endsWith(".png") ? "image/png" : "application/octet-stream";
      const file = (await storeStudioFile({ shop: SHOP, kind: "studio_mockup_asset", bytes, mimeType, sha256: sha(bytes) })).file;
      assets.push({ assetKey: key, role: key.replace(/\..*$/, ""), fileId: file.id });
    }
    views.push({ key: d, label: view.label, kind: view.kind, sortOrder: i, config, configSha256: viewConfigSha256(config), assets: { create: assets } });
  }
  const template = await db.mockupTemplate.create({ data: { shop: SHOP, productBaseId: base.id, key: "mockups-design-md1231", version: 1, name: "Mockups Design glossy white ceramic mug", views: { create: views } } });
  await db.mockupTemplate.update({ where: { id: template.id }, data: { status: "active", lockedAt: now } });
  const importMs = Math.round(performance.now() - tImport);

  // --- run the queue like the worker does, timing each job ---------------------
  // One upload is interrupted on purpose (3rd put of run 1) to record retry behaviour.
  let puts = 0;
  let failNextAt = 3;
  setStorage({
    name: "local",
    get: (k) => real.get(k),
    delete: (k) => real.delete(k),
    put: async (k, b, t) => {
      puts++;
      if (puts === failNextAt) throw new Error("simulated interrupted upload");
      return real.put(k, b, t);
    },
  });
  const jobLog: { job: string; attempt: number; ms: number; ok: boolean; error?: string; rendered?: number; loadMs?: number; renders?: unknown[] }[] = [];
  async function drain() {
    for (;;) {
      await db.job.updateMany({ where: { status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } }); // skip retry backoff in this pilot
      const job = await claimNext();
      if (!job) return;
      const t0 = performance.now();
      try {
        // Same call as the worker's render_mockup handler, keeping its stats.
        const stats = await renderMockupJob(job.shop, JSON.parse(job.payload));
        await completeJob(job.id);
        jobLog.push({ job: job.id, attempt: job.attempts, ms: Math.round(performance.now() - t0), ok: true, rendered: stats.rendered, loadMs: stats.loadMs, renders: stats.renders.map((r) => ({ side: r.sideKey, renderMs: r.renderMs, uploadMs: r.uploadMs, bytes: r.bytes })) });
      } catch (err) {
        await failJob(job, err);
        jobLog.push({ job: job.id, attempt: job.attempts, ms: Math.round(performance.now() - t0), ok: false, error: (err as Error).message });
      }
    }
  }

  const runs: Record<string, unknown> = {};
  const rssBeforeRendersMb = Math.round(process.memoryUsage().rss / 1e6);
  for (const [name, sample] of [["plain", null], ["personalized", SAMPLE]] as const) {
    peakRss = 0;
    const t0 = performance.now();
    const req = await requestMockups({ shop: SHOP, artworkVersionId: version.id, mockupTemplateId: template.id, sample });
    const requestMs = Math.round(performance.now() - t0);
    const from = jobLog.length;
    await drain();
    if (name === "plain") failNextAt = -1;
    runs[name] = { requestMs, created: req.created, jobs: req.jobs.length, totalMs: Math.round(performance.now() - t0), peakRssMb: Math.round(peakRss / 1e6), jobRuns: jobLog.slice(from) };
  }
  const t2 = performance.now();
  const again = await requestMockups({ shop: SHOP, artworkVersionId: version.id, mockupTemplateId: template.id });
  runs.repeat = { reused: again.reused, created: again.created, jobs: again.jobs.length, ms: Math.round(performance.now() - t2) };
  clearInterval(sampler);

  // --- results -----------------------------------------------------------------
  const rows = await db.generatedMockup.findMany({ include: { file: true, view: true, productBaseVariant: true }, orderBy: [{ createdAt: "asc" }] });
  const renders = [];
  for (const r of rows) {
    const sampleTag = Object.keys(r.sampleInputs as object).length ? "-sample" : "";
    const name = `${r.view.key}-${r.sideKey}-${r.productBaseVariant!.key}${sampleTag}.jpg`;
    const bytes = (await storage().get(r.file!.storageKey))!;
    writeFileSync(path.join(outDir, "renders", name), bytes);
    renders.push({ name, status: r.status, width: r.width, height: r.height, bytes: bytes.length, sha256: r.file!.sha256, inputHash: r.inputHash.slice(0, 16) });
  }

  // Parity with the existing CLI path: same view, master and geometry rendered directly from the package folder.
  const v1 = viewDirs[0];
  const view = parseMockupView(JSON.parse(readFileSync(path.join(templatesDir, v1, "view.json"), "utf8")));
  const loaded = await loadView(view, async (k) => readFileSync(path.join(templatesDir, v1, k)));
  const direct = await renderMockup({ loaded, printAreas: { wrap: { widthMm: Number(A.MUG_AREA.w.toFixed(2)), heightMm: Number(A.MUG_AREA.h.toFixed(2)), wraps: true } }, masters: { wrap: master }, sideKey: "left-panel", colours: {} });
  const viaJob = rows.find((r) => r.view.key === v1 && r.sideKey === "left-panel" && r.productBaseVariant!.key === "white" && !Object.keys(r.sampleInputs as object).length)!;
  const exactGeom = await renderMockup({ loaded, printAreas: { wrap: { widthMm: A.MUG_AREA.w, heightMm: A.MUG_AREA.h, wraps: true } }, masters: { wrap: master }, sideKey: "left-panel", colours: {} });
  const parity = {
    directSha: sha(direct.image),
    jobSha: viaJob.file!.sha256,
    identical: sha(direct.image) === viaJob.file!.sha256,
    exactFloatGeometrySha: sha(exactGeom.image),
    exactFloatGeometryIdentical: sha(exactGeom.image) === viaJob.file!.sha256,
  };

  const after = inputShas();
  const unchanged = Object.keys(before).every((k) => before[k] === after[k]);
  const jobs = await db.job.findMany({ select: { status: true, attempts: true, lastError: true } });
  const report = {
    target,
    importMs,
    runs,
    jobs,
    rssBeforeRendersMb,
    maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
    totalImages: renders.length,
    distinctFiles: new Set(renders.map((r) => r.sha256)).size,
    renders,
    parity,
    inputsUnchanged: unchanged,
    masterSha: before["wrap.png"],
  };
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, renders: undefined }, null, 2));
  await db.$disconnect();
  stopDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
