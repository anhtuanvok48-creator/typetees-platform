/**
 * Dev only: checks the browser preview kit against the server mockup renderer
 * on the real mug template package, and measures kit size and timings.
 *
 *   npm run studio:kit-parity -- --templates <template-package dir> --out <dir> \
 *     [--sample "mood=POWERED BY COFFEE;name=MAYA"] [--colour black]
 *
 * Reads the local template package and the mug master from
 * docs/product-launch/design/3-mug/production (read only). Writes comparison
 * images and report.json to --out (never into docs/ or brand assets).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { renderPrintSvg } from "../../app/customizer/render";
import { buildZoneDesign } from "../../app/customizer/zones";
import { allFontFiles } from "../../app/services/fonts.server";
import { compositeKit, encodeKitMap, prepareStatic, type KitSide, type Rgba } from "../../app/studio/mockup/kit";
import { buildKitBase, buildKitHighlights, buildKitMap, kitArtWidth, kitSize } from "../../app/studio/mockup/kit.server";
import { compositeMockup, loadView, type PrintAreaGeometry } from "../../app/studio/mockup/render.server";
import { parseMockupView } from "../../app/studio/mockup/view";
import { PRODUCTS, templateFor } from "../product-launch/catalog";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../..");
const COLOURS: Record<string, Record<string, string>> = {
  white: {},
  black: { handle: "#1b1c1f", inside: "#1b1c1f" },
  navy: { handle: "#1f2b4a", inside: "#1f2b4a" },
};

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing --${name}`);
}

async function toRgba(buf: Buffer | { data: Uint8Array; width: number; height: number; channels: number }, size?: number): Promise<Rgba> {
  let p = Buffer.isBuffer(buf) ? sharp(buf) : sharp(Buffer.from(buf.data), { raw: { width: buf.width, height: buf.height, channels: buf.channels as 3 } });
  p = p.ensureAlpha();
  if (size) p = p.resize(size, size, { kernel: "lanczos3" });
  const { data, info } = await p.raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

async function main() {
  const templatesDir = path.resolve(arg("templates"));
  const outDir = path.resolve(arg("out"));
  const sampleArg = arg("sample", "mood=POWERED BY COFFEE;name=MAYA");
  const colours = COLOURS[arg("colour", "black")];
  mkdirSync(outDir, { recursive: true });

  const product = PRODUCTS.find((p) => p.key === "mug")!;
  const template = templateFor(product, { artwork: {}, mockup: {}, box: {} });
  const area = template.areas[0];
  const masterPath = path.join(ROOT, "docs/product-launch/design/3-mug/production/wrap.png");
  const master = readFileSync(masterPath);
  const mmeta = await sharp(master).metadata();
  const printAreas: Record<string, PrintAreaGeometry> = { wrap: { widthMm: product.areas[0].mm.w, heightMm: product.areas[0].mm.h, wraps: true } };

  // Server path: personalization drawn on the master by resvg (print renderer).
  const sample = Object.fromEntries(sampleArg.split(";").map((kv) => kv.split("=").map((s) => s.trim()) as [string, string]));
  const built = buildZoneDesign(template.zones, template.areas, sample);
  if (!built.ok) throw new Error(JSON.stringify(built.errors));
  const svg = renderPrintSvg(area, built.value.areas[area.id] ?? [], {
    width: mmeta.width!,
    resolveImage: () => null,
    artwork: { href: `data:image/png;base64,${master.toString("base64")}`, width: mmeta.width!, height: mmeta.height! },
  });
  const personalized = Buffer.from(new Resvg(svg, { font: { fontFiles: allFontFiles(), loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng());

  const report: unknown[] = [];
  const views = readdirSync(templatesDir).filter((d) => existsSync(path.join(templatesDir, d, "view.json"))).sort();
  for (const dir of views) {
    const base = path.join(templatesDir, dir);
    const view = parseMockupView(JSON.parse(readFileSync(path.join(base, "view.json"), "utf8")));
    const loaded = await loadView(view, async (key) => readFileSync(path.join(base, key)));
    for (const side of view.sides) {
      const t0 = performance.now();
      const size = kitSize(loaded, side, 1000);
      const { map } = buildKitMap(loaded, side, printAreas, { wrap: { width: mmeta.width!, height: mmeta.height! } }, size);
      const hl = await buildKitHighlights(loaded, side, size);
      const baseR = await buildKitBase(loaded, side, colours, size);
      const t1 = performance.now();
      // What the browser gets: the encoded parts, decoded again.
      const hlPng = hl ? await sharp(Buffer.from(hl.data), { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer() : null;
      const baseJpg = await sharp(Buffer.from(baseR.data), { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer();
      const artWidth = Math.min(mmeta.width!, kitArtWidth(map));
      const artH = Math.round((artWidth * area.heightIn) / area.widthIn);
      const art = await toRgba(await sharp(personalized).resize(artWidth, artH, { fit: "fill", kernel: "lanczos3" }).png().toBuffer());
      const kit: KitSide = {
        map,
        base: await toRgba(baseJpg),
        hl: hlPng ? await toRgba(hlPng) : null,
        lut: view.curvesLut ?? null,
      };
      const t2 = performance.now();
      const st = prepareStatic(kit);
      const t3 = performance.now();
      const out = new Uint8ClampedArray(st.length);
      const runs = 20;
      for (let i = 0; i < runs; i++) {
        out.set(st);
        compositeKit(kit, art, true, out);
      }
      const t4 = performance.now();

      const server = await compositeMockup({ loaded, printAreas, masters: { wrap: personalized }, sideKey: side.key, colours });
      const expected = await toRgba({ ...server.raster, channels: 3 }, size);

      let sum = 0, worst = 0;
      const hist = new Uint32Array(256);
      for (let p = 0; p < out.length; p += 4)
        for (let k = 0; k < 3; k++) {
          const d = Math.abs(out[p + k] - expected.data[p + k]);
          sum += d;
          hist[d]++;
          if (d > worst) worst = d;
        }
      const total = (out.length / 4) * 3;
      let acc = 0, p99 = 0;
      for (let d = 0; d < 256; d++) {
        acc += hist[d];
        if (acc >= total * 0.99) { p99 = d; break; }
      }
      const name = `${view.key}-${side.key}`;
      await sharp(Buffer.from(out.buffer), { raw: { width: size, height: size, channels: 4 } }).removeAlpha().png().toFile(path.join(outDir, `${name}-client.png`));
      await sharp(Buffer.from(expected.data), { raw: { width: size, height: size, channels: 4 } }).removeAlpha().png().toFile(path.join(outDir, `${name}-server.png`));

      const mapGz = gzipSync(encodeKitMap(map), { level: 9 });
      const artWebp = await sharp(master).resize(artWidth, artH, { fit: "fill" }).webp({ quality: 92, alphaQuality: 100 }).toBuffer();
      const entry = {
        view: view.key,
        side: side.key,
        size,
        artWidth,
        box: map.box,
        diff: { mean: +(sum / total).toFixed(3), p99, worst },
        ms: { kitBuild: Math.round(t1 - t0), prepareStatic: Math.round(t3 - t2), compositePerEdit: +((t4 - t3) / runs).toFixed(2) },
        bytes: { mapGzip: mapGz.length, highlightsJpeg: hlPng?.length ?? 0, baseJpeg: baseJpg.length, artWebp: artWebp.length },
      };
      report.push(entry);
      console.log(JSON.stringify(entry));
    }
  }
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ sample, colours, renders: report }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
