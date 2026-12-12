/**
 * Builds the launch artwork for the six products:
 *   docs/product-launch/design/<n>-<key>/production/<area>.png  print master (no personalization)
 *   docs/product-launch/design/<n>-<key>/preview-<i>.png         product image with a sample personalization
 *   docs/product-launch/design/<n>-<key>/mockup-blank.png        product photo for the customizer stage
 *   docs/product-launch/design/<n>-<key>/source/<area>.svg       vector source (fonts referenced, not embedded)
 *   docs/product-launch/design/manifest.json                     sizes, boxes, hashes for the dev-store setup
 *
 *   npm run artwork:build
 *
 * Needs the BM Daniel TTF at assets/fonts/BAEMIN FONT/BMDANIEL-Bold.ttf (git-ignored).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { renderLayers } from "../../app/customizer/render";
import { buildZoneDesign } from "../../app/customizer/zones";
import { allFontFiles } from "../../app/services/fonts.server";
import { C } from "./art";
import * as A from "./art";
import { PRODUCTS, pxAt, templateFor, type LaunchProduct } from "./catalog";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd(), "../..");
const OUT = path.join(ROOT, "docs/product-launch/design");
const BM_DANIEL = path.join(ROOT, "assets/fonts/BAEMIN FONT/BMDANIEL-Bold.ttf");

function fontFiles() {
  if (!existsSync(BM_DANIEL)) throw new Error(`Missing ${BM_DANIEL} (BM Daniel display font).`);
  const extra = ["700Bold", "800ExtraBold"].map((w) => require.resolve(`@expo-google-fonts/montserrat/${w}/Montserrat_${w}.ttf`));
  return [BM_DANIEL, ...allFontFiles(), ...extra];
}
const FONTS = fontFiles();

function render(svg: string, width?: number) {
  const r = new Resvg(svg, {
    ...(width ? { fitTo: { mode: "width" as const, value: width } } : {}),
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Bebas Neue" },
    shapeRendering: 2,
    textRendering: 1,
    imageRendering: 0,
  });
  return Buffer.from(r.render().asPng());
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const dataUri = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

// ---------------------------------------------------------------------------
// Mockups: flat product illustrations, 1600 x 1600, with the print area box.
// ---------------------------------------------------------------------------

const S = 1600;
type Box = { x: number; y: number; w: number; h: number };

interface Stage {
  /** Product drawing under the print area. */
  under: string;
  /** Drawing over the print area (e.g. collar lines, camera). */
  over?: string;
  /** Print area rectangle in the 1600 canvas. */
  box: Box;
  /** Optional clip for the print area (e.g. shirt silhouette). */
  clip?: string;
}

function stageFor(p: LaunchProduct, areaId: string): Stage {
  const a = p.areas.find((x) => x.id === areaId)!;
  const ratio = a.mm.h / a.mm.w;
  switch (p.key) {
    case "stickers": {
      const w = 1380, h = w * ratio, x = (S - w) / 2, y = (S - h) / 2;
      return {
        box: { x, y, w, h },
        under: `<rect x="${x - 30}" y="${y - 30}" width="${w + 60}" height="${h + 60}" rx="18" fill="#E9EDF6" stroke="#CDD5E6" stroke-width="3"/>`,
      };
    }
    case "hawaiian": {
      const h = 1440, w = h / ratio, x = (S - w) / 2, y = 90;
      const pt = (fx: number, fy: number) => `${x + fx * w},${y + fy * h}`;
      const shirt = `M${pt(0.4, 0.05)} L${pt(0.22, 0.1)} L${pt(0.02, 0.3)} L${pt(0.12, 0.42)} L${pt(0.2, 0.36)} L${pt(0.2, 0.97)} L${pt(0.8, 0.97)} L${pt(0.8, 0.36)} L${pt(0.88, 0.42)} L${pt(0.98, 0.3)} L${pt(0.78, 0.1)} L${pt(0.6, 0.05)} L${pt(0.5, 0.2)} Z`;
      const over =
        `<path d="${shirt}" fill="none" stroke="${C.ink}" stroke-width="5" stroke-linejoin="round"/>` +
        `<path d="M${pt(0.4, 0.05)} L${pt(0.47, 0.19)} L${pt(0.35, 0.15)} Z M${pt(0.6, 0.05)} L${pt(0.53, 0.19)} L${pt(0.65, 0.15)} Z" fill="${C.ink}" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="3" stroke-linejoin="round"/>` +
        `<path d="M${pt(0.5, 0.24)} L${pt(0.5, 0.97)}" stroke="${C.ink}" stroke-width="4"/>` +
        [0.32, 0.47, 0.62, 0.77, 0.9].map((fy) => `<circle cx="${x + 0.515 * w}" cy="${y + fy * h}" r="9" fill="#F4F1E8" stroke="${C.ink}" stroke-width="2"/>`).join("") +
        `<path d="M${pt(0.2, 0.36)} L${pt(0.22, 0.1)} M${pt(0.8, 0.36)} L${pt(0.78, 0.1)}" stroke="${C.ink}" stroke-width="3" stroke-opacity="0.6"/>`;
      return { box: { x, y, w, h }, clip: shirt, under: `<path d="${shirt}" fill="#FFFFFF"/>`, over };
    }
    case "mug":
    case "tumbler": {
      const w = 1440, h = w * ratio, x = (S - w) / 2, y = (S - h) / 2 + (p.key === "tumbler" ? 60 : 40);
      const rim = p.key === "mug" ? `<rect x="${x}" y="${y - 70}" width="${w}" height="56" rx="14" fill="${C.ink}"/>` : `<rect x="${x + 40}" y="${y - 110}" width="${w - 80}" height="90" rx="22" fill="#DADFEA"/><rect x="${x + w / 2 - 14}" y="${y - 220}" width="28" height="120" rx="12" fill="#C9D0DF"/>`;
      const label = `<text x="${S / 2}" y="${y + h + 70}" font-family="Bebas Neue" font-size="40" fill="#6B7385" text-anchor="middle" letter-spacing="3">FULL WRAP, SHOWN FLAT</text>`;
      return { box: { x, y, w, h }, under: `${rim}<rect x="${x - 6}" y="${y - 6}" width="${w + 12}" height="${h + 12}" rx="10" fill="#FFFFFF" stroke="#CDD5E6" stroke-width="3"/>${label}` };
    }
    case "phone": {
      const h = 1400, w = h / ratio, x = (S - w) / 2, y = 100, r = 110;
      const clip = `M${x + r},${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w},${y + r} V${y + h - r} A${r} ${r} 0 0 1 ${x + w - r},${y + h} H${x + r} A${r} ${r} 0 0 1 ${x},${y + h - r} V${y + r} A${r} ${r} 0 0 1 ${x + r},${y} Z`;
      const cam =
        `<rect x="${x + 40}" y="${y + 40}" width="${w * 0.42}" height="${w * 0.42}" rx="70" fill="${C.ink}" fill-opacity="0.92"/>` +
        [[0.13, 0.13], [0.13, 0.33], [0.33, 0.23]].map(([fx, fy]) => `<circle cx="${x + 40 + fx * w}" cy="${y + 40 + fy * w}" r="${w * 0.075}" fill="#2B2F3A" stroke="#555B6B" stroke-width="6"/>`).join("");
      return { box: { x, y, w, h }, clip, under: `<path d="${clip}" fill="${C.ink}"/>`, over: `${cam}<path d="${clip}" fill="none" stroke="${C.ink}" stroke-width="10"/>` };
    }
    case "airpods": {
      const cw = 820, ch = 980, cx = (S - cw) / 2, cy = 300;
      const w = 560, h = w * ratio, x = (S - w) / 2, y = cy + 330;
      const under =
        `<rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="230" fill="#F7F8FB" stroke="#C5CCDA" stroke-width="6"/>` +
        `<path d="M${cx + 20},${cy + 270} H${cx + cw - 20}" stroke="#C5CCDA" stroke-width="5"/>` +
        `<rect x="${S / 2 - 22}" y="${cy + 250}" width="44" height="14" rx="7" fill="#C5CCDA"/>`;
      return { box: { x, y, w, h }, under };
    }
  }
  throw new Error(p.key);
}

function stageSvg(p: LaunchProduct, areaId: string, inner: string | null) {
  const st = stageFor(p, areaId);
  const clipDef = st.clip ? `<clipPath id="pa"><path d="${st.clip}"/></clipPath>` : "";
  const placed = inner
    ? `<g ${st.clip ? 'clip-path="url(#pa)"' : ""}><svg x="${st.box.x}" y="${st.box.y}" width="${st.box.w}" height="${st.box.h}" viewBox="0 0 1000 ${(1000 * st.box.h) / st.box.w}" preserveAspectRatio="none">${inner}</svg></g>`
    : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}"><defs>${clipDef}</defs>` +
    `<rect width="${S}" height="${S}" fill="#F4F6FB"/>${st.under}${placed}${st.over ?? ""}</svg>`;
  return { svg, box: { x: st.box.x / S, y: st.box.y / S, width: st.box.w / S, height: st.box.h / S } };
}

// ---------------------------------------------------------------------------

const SAMPLES: Record<string, Record<string, string>[]> = {
  stickers: [{ nickname: "SKY" }, { nickname: "KICKFLIP K" }],
  hawaiian: [{ initials: "JLR" }],
  mug: [{ mood: "MAIN CHARACTER ENERGY", name: "MAYA" }, { mood: "NOT A MORNING PERSON", name: "JORDAN" }],
  tumbler: [{ name: "JORDAN" }],
  phone: [{ name: "ALEX" }],
  airpods: [{ initials: "KO" }],
};

async function main() {
  const manifest: Record<string, unknown> = {};
  for (const [i, p] of PRODUCTS.entries()) {
    const dir = path.join(OUT, `${i + 1}-${p.key}`);
    mkdirSync(path.join(dir, "production"), { recursive: true });
    mkdirSync(path.join(dir, "source"), { recursive: true });
    const areas: Record<string, unknown> = {};
    const masters: Record<string, Buffer> = {};

    for (const a of p.areas) {
      const px = pxAt(a.mm.w, p.dpi);
      const svg = a.art(px);
      writeFileSync(path.join(dir, "source", `${a.id}.svg`), svg);
      const raw = render(svg);
      const png = await sharp(raw).withMetadata({ density: p.dpi }).png({ compressionLevel: 9, palette: false }).toBuffer();
      masters[a.id] = png;
      const meta = await sharp(png).metadata();
      writeFileSync(path.join(dir, "production", `${a.id}.png`), png);
      areas[a.id] = { file: `production/${a.id}.png`, width: meta.width, height: meta.height, dpi: p.dpi, mm: a.mm, viewId: a.viewId, sha256: sha(png), bytes: png.length };
      console.log(`${p.key}/${a.id}: ${meta.width}x${meta.height} (${Math.round(png.length / 1024)} KB)`);
    }
    if (p.key === "hawaiian") {
      const tile = await sharp(render(A.hawaiianTile(4252))).withMetadata({ density: 150 }).png({ compressionLevel: 9 }).toBuffer();
      writeFileSync(path.join(dir, "production", "pattern-tile-4252.png"), tile);
      areas["pattern-tile"] = { file: "production/pattern-tile-4252.png", width: 4252, height: 4252, dpi: 150, sha256: sha(tile), bytes: tile.length };
    }

    // Customizer stage photo (blank product) and the print area box on it.
    const zoneArea = p.zones[0].areaId;
    const blank = stageSvg(p, zoneArea, null);
    writeFileSync(path.join(dir, "mockup-blank.png"), render(blank.svg));

    // Previews: artwork + sample personalization, drawn with the customizer's renderer.
    const template = templateFor(p, { artwork: {}, mockup: {}, box: { [zoneArea]: blank.box } });
    const previews: string[] = [];
    for (const [n, sample] of SAMPLES[p.key].entries()) {
      const built = buildZoneDesign(template.zones, template.areas, sample);
      if (!built.ok) throw new Error(`${p.key} sample: ${JSON.stringify(built.errors)}`);
      const area = template.areas.find((x) => x.id === zoneArea)!;
      const art = await sharp(masters[zoneArea]).resize({ width: 1600, withoutEnlargement: true }).png().toBuffer();
      const artMeta = await sharp(art).metadata();
      const inner = renderLayers(area, built.value.areas[zoneArea] ?? [], {
        width: 1000,
        resolveImage: () => null,
        idPrefix: `p${n}`,
        artwork: { href: dataUri(art), width: artMeta.width!, height: artMeta.height! },
      });
      const file = `preview-${n + 1}.png`;
      writeFileSync(path.join(dir, file), render(stageSvg(p, zoneArea, inner).svg));
      previews.push(file);
    }

    manifest[p.key] = {
      dir: path.relative(OUT, dir),
      handle: p.handle,
      zoneArea,
      stageBox: blank.box,
      areas,
      previews,
      mockup: "mockup-blank.png",
    };
  }
  writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify({ generatedAt: new Date().toISOString(), products: manifest }, null, 2) + "\n");
  console.log("manifest written");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
