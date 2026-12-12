/**
 * Typetees Studio, dev only: memory and speed benchmark for the mockup engine.
 *
 *   npm run studio:benchmark -- --templates <dir> --masters <dir> --out <dir>
 *
 * <masters> holds wrap.png (print master) and wrap-sample.png (the same master
 * with sample personalization, made once by render-mockups). Both are only
 * read. Every "single" scenario runs in a fresh child process so its peak RSS
 * is its own; the batch runs every render in one process.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadView, renderMockup } from "../../app/studio/mockup/render.server";
import { parseMockupView } from "../../app/studio/mockup/view";

// Optional: STUDIO_SHARP_LEAN=1 turns off libvips' operation cache and uses one
// libvips thread, to measure what the worker would gain from those settings.
if (process.env.STUDIO_SHARP_LEAN === "1") {
  sharp.cache(false);
  sharp.concurrency(1);
}

const PRINT_AREAS = { wrap: { widthMm: 225, heightMm: (225 * 1897) / 4429, wraps: true } };
const COLOURS: Record<string, Record<string, string>> = {
  white: {},
  black: { handle: "#1b1c1f", inside: "#1b1c1f" },
  navy: { handle: "#1f2b4a", inside: "#1f2b4a" },
};

interface Scenario { name: string; view: string; side: string; colour: string; master: "wrap" | "wrap-sample" }

const SINGLES: Scenario[] = [
  { name: "white", view: "mug-view-1", side: "left-panel", colour: "white", master: "wrap" },
  { name: "black-two-tone", view: "mug-view-2", side: "right-panel", colour: "black", master: "wrap" },
  { name: "navy-two-tone", view: "mug-view-3", side: "left-panel", colour: "navy", master: "wrap" },
  { name: "personalized-navy", view: "mug-view-1", side: "right-panel", colour: "navy", master: "wrap-sample" },
];

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`Missing --${name}`);
  return process.argv[i + 1];
}

const mb = (bytes: number) => Math.round((bytes / 1e6) * 10) / 10;
/** maxRSS is reported in kilobytes by Node on macOS and Linux. */
const peakMb = () => Math.round((process.resourceUsage().maxRSS * 1024) / 1e5) / 10;

async function renderOne(templates: string, masters: string, s: Scenario, outDir: string, cache?: Map<string, Awaited<ReturnType<typeof loadView>>>) {
  const base = path.join(templates, s.view);
  const t0 = performance.now();
  let loaded = cache?.get(s.view);
  if (!loaded) {
    const view = parseMockupView(JSON.parse(readFileSync(path.join(base, "view.json"), "utf8")));
    loaded = await loadView(view, async (k) => readFileSync(path.join(base, k)));
    cache?.set(s.view, loaded);
  }
  const t1 = performance.now();
  const r = await renderMockup({
    loaded,
    printAreas: PRINT_AREAS,
    masters: { wrap: readFileSync(path.join(masters, `${s.master}.png`)) },
    sideKey: s.side,
    colours: COLOURS[s.colour],
  });
  const t2 = performance.now();
  const file = `${s.name || `${s.view}-${s.side}-${s.colour}-${s.master}`}.jpg`;
  writeFileSync(path.join(outDir, file), r.image);
  return { file, bytes: r.image.length, width: r.width, height: r.height, loadMs: Math.round(t1 - t0), renderMs: Math.round(t2 - t1), ...r.timings, inputHash: r.inputHash };
}

async function child() {
  const s: Scenario = JSON.parse(arg("scenario"));
  const result = await renderOne(arg("templates"), arg("masters"), s, arg("out"));
  process.stdout.write(JSON.stringify({ ...result, peakRssMb: peakMb() }) + "\n");
}

async function main() {
  const templates = path.resolve(arg("templates"));
  const masters = path.resolve(arg("masters"));
  const out = path.resolve(arg("out"));
  const label = process.argv.includes("--label") ? arg("label") : "run";
  mkdirSync(path.join(out, "single"), { recursive: true });
  mkdirSync(path.join(out, "batch"), { recursive: true });

  const singles = [];
  for (const s of SINGLES) {
    const runs: Record<string, number>[] = [];
    for (let i = 0; i < 3; i++) {
      const p = spawnSync(process.execPath, [process.argv[1], "--child", "--scenario", JSON.stringify(s), "--templates", templates, "--masters", masters, "--out", path.join(out, "single")], { encoding: "utf8" });
      if (p.status !== 0) throw new Error(p.stderr);
      runs.push(JSON.parse(p.stdout.trim().split("\n").pop()!));
    }
    const pick = (k: string) => runs.map((r) => r[k] as number);
    singles.push({
      scenario: s.name,
      peakRssMb: Math.max(...pick("peakRssMb")),
      totalMsAvg: Math.round(pick("loadMs").reduce((a, b, i) => a + b + pick("renderMs")[i], 0) / runs.length),
      renderMsAvg: Math.round(pick("renderMs").reduce((a, b) => a + b, 0) / runs.length),
      renderMsMax: Math.max(...pick("renderMs")),
      loadMsAvg: Math.round(pick("loadMs").reduce((a, b) => a + b, 0) / runs.length),
      bytes: runs[0].bytes,
      size: `${runs[0].width}x${runs[0].height}`,
    });
    console.log(JSON.stringify(singles.at(-1)));
  }

  // Batch: every view x side x colour, plus the personalized master, one process.
  const views = readdirSync(templates).filter((d) => existsSync(path.join(templates, d, "view.json"))).sort();
  const batch: Scenario[] = [];
  for (const v of views)
    for (const side of ["left-panel", "right-panel"]) {
      for (const colour of Object.keys(COLOURS)) batch.push({ name: "", view: v, side, colour, master: "wrap" });
      batch.push({ name: "", view: v, side, colour: "navy", master: "wrap-sample" });
    }
  const cache = new Map<string, Awaited<ReturnType<typeof loadView>>>();
  const samples: number[] = [];
  const times: number[] = [];
  const bytes: number[] = [];
  const tb = performance.now();
  let lastView = "";
  for (const s of batch) {
    if (s.view !== lastView) { cache.clear(); lastView = s.view; } // one view in memory at a time
    const r = await renderOne(templates, masters, s, path.join(out, "batch"), cache);
    samples.push(mb(process.memoryUsage().rss));
    times.push(r.renderMs);
    bytes.push(r.bytes);
  }
  const batchResult = {
    renders: batch.length,
    totalMs: Math.round(performance.now() - tb),
    renderMsAvg: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
    renderMsMax: Math.max(...times),
    rssMbAfterEachMax: Math.max(...samples),
    rssMbAfterEachMin: Math.min(...samples),
    peakRssMb: peakMb(),
    bytesAvg: Math.round(bytes.reduce((a, b) => a + b, 0) / bytes.length),
  };
  console.log(JSON.stringify(batchResult));
  writeFileSync(path.join(out, "benchmark.json"), JSON.stringify({ label, node: process.version, platform: `${process.platform}-${process.arch}`, singles, batch: batchResult }, null, 2));
}

(process.argv.includes("--child") ? child() : main()).catch((err) => {
  console.error(err);
  process.exit(1);
});
