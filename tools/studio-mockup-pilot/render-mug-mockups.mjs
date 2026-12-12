// Typetees Studio pilot (not production code): render mug mockups from the
// template packages written by extract_mug_template.py.
//
// The renderer needs no Photoshop and no PSD: only flat PNG layers, a UV map
// and a JSON file per view. It uses sharp (already in the app) for decoding,
// resizing and encoding, and plain JS loops over raw pixels for the warp and
// blend modes, which sharp does not offer.
//
// Usage:
//   node render-mug-mockups.mjs <templates-dir> <artwork.png> <out-dir> [--calibrate]
//
// --calibrate renders each view's own placeholder artwork and compares the
// result with the creator's preview JPG (which must sit next to the PSDs; pass
// its folder with --previews <dir>).

import { createRequire } from "node:module";
import { readFile, mkdir, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../apps/typetees-customizer/package.json"));
const sharp = require("sharp");

// Pilot product mapping: Daily Mood Club mug, 11 oz, full wrap 225 x 96.4 mm.
// A 82 mm mug shows about half its circumference to the camera (~129 mm).
// ASSUMPTION (check against the first PrintDoors proof): with the handle on
// the right the left half of the wrap faces the camera; mirroring the scene
// shows the right half.
const PRODUCT = {
  wrapMm: { w: 225, h: 96.4 },
  visibleMm: 129,
  sides: [
    { id: "left-panel", startMm: 0, mirror: false },
    { id: "right-panel", startMm: 225 - 129, mirror: true },
  ],
};

const OUTPUT = { size: 2048, jpegQuality: 90 };

async function loadRaw(file, channels) {
  const img = sharp(file).ensureAlpha();
  const { data, info } = await (channels === 1 ? sharp(file).greyscale().raw() : img.raw()).toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

async function loadTemplate(dir) {
  const meta = JSON.parse(await readFile(path.join(dir, "template.json"), "utf8"));
  const [background, shading, highlights, mask] = await Promise.all([
    loadRaw(path.join(dir, "background.png"), 4),
    loadRaw(path.join(dir, "shading.png"), 4),
    loadRaw(path.join(dir, "highlights.png"), 4),
    loadRaw(path.join(dir, "design-mask.png"), 1),
  ]);
  const uvBuf = await readFile(path.join(dir, "uv.bin"));
  const uv = new Uint16Array(uvBuf.buffer, uvBuf.byteOffset, uvBuf.byteLength / 2);
  return { dir, meta, background, shading, highlights, mask, uv };
}

// Cut the visible window out of the flat wrap and size it to the smart
// object's artboard (scale by width, centre vertically).
async function artworkWindow(artworkFile, side, art) {
  const src = sharp(artworkFile).ensureAlpha();
  const { width: W, height: H } = await src.metadata();
  const pxPerMm = W / PRODUCT.wrapMm.w;
  const x0 = Math.round(side.startMm * pxPerMm);
  const w = Math.round(PRODUCT.visibleMm * pxPerMm);
  const window = await sharp(artworkFile).ensureAlpha().extract({ left: x0, top: 0, width: Math.min(w, W - x0), height: H }).png().toBuffer();
  const scale = art.width / w;
  const scaledH = Math.round(H * scale);
  let img = sharp(window).resize(art.width, scaledH, { kernel: "lanczos3" });
  let buf = await img.png().toBuffer();
  if (scaledH >= art.height) {
    buf = await sharp(buf).extract({ left: 0, top: Math.floor((scaledH - art.height) / 2), width: art.width, height: art.height }).png().toBuffer();
  } else {
    const pad = art.height - scaledH;
    buf = await sharp(buf).extend({ top: Math.floor(pad / 2), bottom: Math.ceil(pad / 2), left: 0, right: 0, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  }
  if (side.mirror) buf = await sharp(buf).flop().png().toBuffer();
  return loadRaw(buf, 4);
}

function sampleBilinear(img, x, y, out) {
  const { data, width, height } = img;
  x = Math.min(Math.max(x, 0), width - 1.001);
  y = Math.min(Math.max(y, 0), height - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i00 = (y0 * width + x0) * 4, i10 = i00 + 4, i01 = i00 + width * 4, i11 = i01 + 4;
  for (let c = 0; c < 4; c++) {
    const a = data[i00 + c] * (1 - fx) + data[i10 + c] * fx;
    const b = data[i01 + c] * (1 - fx) + data[i11 + c] * fx;
    out[c] = a * (1 - fy) + b * fy;
  }
}

function composite(t, art) {
  const { width, height } = t.background;
  const out = Buffer.alloc(width * height * 3);
  const bg = t.background.data, sh = t.shading.data, hl = t.highlights.data, mk = t.mask.data;
  const box = t.meta.uvBox;
  const lut = t.meta.curvesLut;
  const px = new Float64Array(4);
  const aw = art.width, ah = art.height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let r = bg[i * 4], g = bg[i * 4 + 1], b = bg[i * 4 + 2];
      // 1. Artwork through the UV map, clipped by the design mask.
      const bx = x - box.x, by = y - box.y;
      if (bx >= 0 && by >= 0 && bx < box.width && by < box.height) {
        const k = (by * box.width + bx) * 2;
        const u = t.uv[k], v = t.uv[k + 1];
        if (u !== 65535) {
          sampleBilinear(art, (u / 65534) * aw - 0.5, (v / 65534) * ah - 0.5, px);
          const a = (px[3] / 255) * (mk[i] / 255);
          if (a > 0) {
            // 2. Shading multiplies the artwork only (clipped layer).
            const sa = sh[i * 4 + 3] / 255;
            const ar = px[0] * (1 - sa + (sa * sh[i * 4]) / 255);
            const ag = px[1] * (1 - sa + (sa * sh[i * 4 + 1]) / 255);
            const ab = px[2] * (1 - sa + (sa * sh[i * 4 + 2]) / 255);
            r = r * (1 - a) + ar * a;
            g = g * (1 - a) + ag * a;
            b = b * (1 - a) + ab * a;
          }
        }
      }
      // 3. Highlights in screen mode over everything.
      const ha = hl[i * 4 + 3] / 255;
      if (ha > 0) {
        r = 255 - ((255 - r) * (255 - hl[i * 4] * ha)) / 255;
        g = 255 - ((255 - g) * (255 - hl[i * 4 + 1] * ha)) / 255;
        b = 255 - ((255 - b) * (255 - hl[i * 4 + 2] * ha)) / 255;
      }
      // 4. Master curve.
      r = Math.round(r); g = Math.round(g); b = Math.round(b);
      if (lut) { r = lut[r]; g = lut[g]; b = lut[b]; }
      out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b;
    }
  }
  return { data: out, width, height };
}

// Square crop centred on the mug, so every view exports at the same size.
function squareCrop(t) {
  const { width, height } = t.background;
  const side = Math.min(width, height);
  const [x0, y0, x1, y1] = t.meta.subjectBox;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const left = Math.round(Math.min(Math.max(cx - side / 2, 0), width - side));
  const top = Math.round(Math.min(Math.max(cy - side / 2, 0), height - side));
  return { left, top, width: side, height: side };
}

async function renderView(t, art, mirror) {
  const t0 = performance.now();
  const img = composite(t, art);
  let s = sharp(img.data, { raw: { width: img.width, height: img.height, channels: 3 } });
  let full = await s.png().toBuffer();
  if (mirror) full = await sharp(full).flop().png().toBuffer();
  const crop = squareCrop(t);
  const cropBox = mirror ? { ...crop, left: img.width - crop.left - crop.width } : crop;
  const square = await sharp(full).extract(cropBox).resize(OUTPUT.size, OUTPUT.size, { kernel: "lanczos3" })
    .withMetadata({ density: 72 }).toColourspace("srgb").jpeg({ quality: OUTPUT.jpegQuality, mozjpeg: true }).toBuffer();
  return { full, square, ms: Math.round(performance.now() - t0) };
}

async function calibrate(t, previewsDir) {
  const art = await loadRaw(path.join(t.dir, "calibration-artwork.png"), 4);
  const { full } = await renderView(t, art, false);
  const preview = path.join(previewsDir, t.meta.source.replace(/\.psd$/, ".jpg"));
  const ref = await sharp(preview).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const ours = await sharp(full).resize(ref.info.width, ref.info.height, { kernel: "lanczos3" }).removeAlpha().raw().toBuffer();
  let se = 0, ae = 0;
  for (let i = 0; i < ours.length; i++) { const d = ours[i] - ref.data[i]; se += d * d; ae += Math.abs(d); }
  const mse = se / ours.length;
  return { full, meanAbsError: ae / ours.length, psnr: 10 * Math.log10((255 * 255) / mse) };
}

async function main() {
  const [templatesDir, artworkFile, outDir, ...flags] = process.argv.slice(2);
  const previewsDir = flags.includes("--previews") ? flags[flags.indexOf("--previews") + 1] : null;
  await mkdir(outDir, { recursive: true });
  const views = (await readdir(templatesDir)).filter((d) => d.startsWith("mug-view-")).sort();
  const report = { artwork: path.basename(artworkFile), output: OUTPUT, product: PRODUCT, views: [] };
  for (const v of views) {
    const t = await loadTemplate(path.join(templatesDir, v));
    const entry = { view: v, source: t.meta.source, renders: [] };
    if (previewsDir) {
      const c = await calibrate(t, previewsDir);
      await writeFile(path.join(outDir, `${v}-calibration.png`), await sharp(c.full).resize(1600).png().toBuffer());
      entry.calibration = { meanAbsError: +c.meanAbsError.toFixed(2), psnrDb: +c.psnr.toFixed(2) };
    }
    for (const side of PRODUCT.sides) {
      const art = await artworkWindow(artworkFile, side, t.meta.artwork);
      const r = await renderView(t, art, side.mirror);
      const name = `${v}-${side.id}`;
      await writeFile(path.join(outDir, `${name}.jpg`), r.square);
      await writeFile(path.join(outDir, `${name}-full.png`), r.full);
      entry.renders.push({ file: `${name}.jpg`, ms: r.ms });
    }
    report.views.push(entry);
    console.log(JSON.stringify(entry));
  }
  await writeFile(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
