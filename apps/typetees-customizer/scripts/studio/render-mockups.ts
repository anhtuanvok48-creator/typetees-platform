/**
 * Typetees Studio, dev only: render gallery mockups for a launch product from
 * local mockup template packages (made by tools/studio-mockup-pilot).
 *
 *   npm run studio:mockups -- --product mug --templates <dir> --out <dir> \
 *     [--colours white,black,navy] [--sample "mood=POWERED BY COFFEE;name=MAYA"]
 *     [--save-masters <dir>]   (writes the personalized masters there; never into docs/)
 *
 * <dir> holds one folder per view, each with view.json and its assets.
 * Masters are read from docs/product-launch/design/<n>-<key>/production and
 * are never modified. With --sample the zones are drawn first with the same
 * renderer as print files (renderPrintSvg), then mocked up. Nothing is
 * uploaded anywhere; outputs are mockups, never print files.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { renderPrintSvg } from "../../app/customizer/render";
import { buildZoneDesign } from "../../app/customizer/zones";
import { allFontFiles } from "../../app/services/fonts.server";
import { loadView, renderMockup, type PrintAreaGeometry } from "../../app/studio/mockup/render.server";
import { parseMockupView } from "../../app/studio/mockup/view";
import { PRODUCTS, templateFor } from "../product-launch/catalog";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../..");

/** Two-tone variant colours (approximate; match against supplier photos). */
const VARIANT_COLOURS: Record<string, Record<string, string>> = {
  white: {},
  black: { handle: "#1b1c1f", inside: "#1b1c1f" },
  navy: { handle: "#1f2b4a", inside: "#1f2b4a" },
};

/** Print areas that wrap around the product. */
const WRAPS = new Set(["mug", "tumbler"]);

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing --${name}`);
}

async function personalize(productKey: string, masters: Record<string, Buffer>, sample: Record<string, string>) {
  const p = PRODUCTS.find((x) => x.key === productKey)!;
  const template = templateFor(p, { artwork: {}, mockup: {}, box: {} });
  const built = buildZoneDesign(template.zones, template.areas, sample);
  if (!built.ok) throw new Error(`sample rejected: ${JSON.stringify(built.errors)}`);
  const out: Record<string, Buffer> = { ...masters };
  for (const area of template.areas) {
    const layers = built.value.areas[area.id];
    if (!layers?.length || !masters[area.id]) continue;
    const meta = await sharp(masters[area.id]).metadata();
    const svg = renderPrintSvg(area, layers, {
      width: meta.width!,
      resolveImage: () => null,
      artwork: { href: `data:image/png;base64,${masters[area.id].toString("base64")}`, width: meta.width!, height: meta.height! },
    });
    const png = new Resvg(svg, { font: { fontFiles: allFontFiles(), loadSystemFonts: false, defaultFontFamily: "Bebas Neue" } }).render().asPng();
    out[area.id] = Buffer.from(png);
  }
  return out;
}

async function main() {
  const productKey = arg("product");
  const templatesDir = path.resolve(arg("templates"));
  const outDir = path.resolve(arg("out"));
  const colourNames = arg("colours", "white").split(",").map((s) => s.trim()).filter(Boolean);
  const sampleArg = arg("sample", "");

  const index = PRODUCTS.findIndex((p) => p.key === productKey);
  if (index < 0) throw new Error(`Unknown product ${productKey}`);
  const product = PRODUCTS[index];
  const designDir = path.join(ROOT, "docs/product-launch/design", `${index + 1}-${product.key}`);

  const printAreas: Record<string, PrintAreaGeometry> = {};
  let masters: Record<string, Buffer> = {};
  for (const a of product.areas) {
    printAreas[a.id] = { widthMm: a.mm.w, heightMm: a.mm.h, wraps: WRAPS.has(product.key) };
    const file = path.join(designDir, "production", `${a.id}.png`);
    if (existsSync(file)) masters[a.id] = readFileSync(file);
  }
  if (sampleArg) {
    const sample = Object.fromEntries(sampleArg.split(";").map((kv) => kv.split("=").map((s) => s.trim()) as [string, string]));
    masters = await personalize(productKey, masters, sample);
    const saveTo = arg("save-masters", "");
    if (saveTo) {
      mkdirSync(saveTo, { recursive: true });
      for (const [id, b] of Object.entries(masters)) writeFileSync(path.join(saveTo, `${id}-sample.png`), b);
    }
  }

  mkdirSync(outDir, { recursive: true });
  const report: unknown[] = [];
  const views = readdirSync(templatesDir).filter((d) => existsSync(path.join(templatesDir, d, "view.json"))).sort();
  for (const dir of views) {
    const base = path.join(templatesDir, dir);
    const view = parseMockupView(JSON.parse(readFileSync(path.join(base, "view.json"), "utf8")));
    const t0 = performance.now();
    const loaded = await loadView(view, async (key) => readFileSync(path.join(base, key)));
    const loadMs = Math.round(performance.now() - t0);
    for (const colour of colourNames) {
      const colours = VARIANT_COLOURS[colour];
      if (!colours) throw new Error(`Unknown colour ${colour}`);
      for (const side of view.sides) {
        const r = await renderMockup({ loaded, printAreas, masters, sideKey: side.key, colours });
        const name = `${view.key}-${side.key}-${colour}${sampleArg ? "-sample" : ""}.${r.format === "jpeg" ? "jpg" : "webp"}`;
        writeFileSync(path.join(outDir, name), r.image);
        const entry = { file: name, bytes: r.image.length, loadMs, ...r.timings, inputHash: r.inputHash };
        report.push(entry);
        console.log(JSON.stringify(entry));
      }
    }
  }
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ product: productKey, colours: colourNames, sample: sampleArg || null, renders: report, rssMb: Math.round(process.memoryUsage().rss / 1e6) }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
