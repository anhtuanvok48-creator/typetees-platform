// Builds the mockup kit (see kit.ts) for one side of a loaded mockup view, at
// preview size. Runs once per view/side (and per variant colours for the
// base), then the browser composites every edit locally.
//
// Mirrors renderMockup (render.server.ts) step by step: same exported square,
// same colour fills, same window/fit/mirror maths as prepareArtboard, same UV
// sampling convention as drawSurface. The only difference is resolution: the
// full-size layers are averaged down to the preview size here, where the
// server renderer composites at full size and resizes the result.

import sharp from "sharp";
import { cropRaster, createRaster, flopInPlace, hexToRgb, multiplyFill, UV_EMPTY, UV_SCALE, type Patch, type Raster } from "./raster";
import { sourceRegion, type LoadedView, type PrintAreaGeometry } from "./render.server";
import { emptyMap, KIT_UV_SCALE, type KitMap } from "./kit";
import { surfaceWindow, type MockupSide, type MockupSurface } from "./view";

export class KitUnsupportedError extends Error {}

/** Preview side length for a side's exported square. */
export const kitSize = (loaded: LoadedView, side: MockupSide, maxSize: number) => Math.min(maxSize, sourceRegion(loaded.view, side.mirror).width);

const toBuffer = (r: Raster) => Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);

async function resizeRaw(r: Raster, size: number): Promise<Raster> {
  const { data, info } = await sharp(toBuffer(r), { raw: { width: r.width, height: r.height, channels: r.channels } })
    .resize(size, size, { kernel: "lanczos3", fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: r.channels, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** The exported square of the photo with colour fills, resized to `size` and mirrored like the side. RGB. */
export async function buildKitBase(loaded: LoadedView, side: MockupSide, colours: Record<string, string>, size: number): Promise<Raster> {
  const { view } = loaded;
  const target = sourceRegion(view, side.mirror);
  const bg = loaded.background;
  const raster = cropRaster(bg.raster, { x: target.x - bg.x, y: target.y - bg.y, width: target.width, height: target.height });
  const canvas: Patch = { x: target.x, y: target.y, raster };
  for (const f of view.colourFills) {
    const m = loaded.fills.get(f.key);
    const c = (colours[f.key] ?? f.defaultColour).toLowerCase();
    if (m) multiplyFill(canvas, m, hexToRgb(c));
  }
  const out = await resizeRaw(raster, size);
  if (side.mirror) flopInPlace(out);
  return out;
}

/** Highlights premultiplied by their alpha (what Screen adds), resized and mirrored. RGB, or null. */
export async function buildKitHighlights(loaded: LoadedView, side: MockupSide, size: number): Promise<Raster | null> {
  const hl = loaded.highlights;
  if (!hl) return null;
  const target = sourceRegion(loaded.view, side.mirror);
  const r = createRaster(target.width, target.height, 3);
  const src = hl.raster;
  for (let y = 0; y < src.height; y++) {
    const ty = hl.y + y - target.y;
    if (ty < 0 || ty >= target.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = hl.x + x - target.x;
      if (tx < 0 || tx >= target.width) continue;
      const q = (y * src.width + x) * 4;
      const a = src.data[q + 3] / 255;
      if (a === 0) continue;
      const p = (ty * target.width + tx) * 3;
      r.data[p] = Math.round(src.data[q] * a);
      r.data[p + 1] = Math.round(src.data[q + 1] * a);
      r.data[p + 2] = Math.round(src.data[q + 2] * a);
    }
  }
  const out = await resizeRaw(r, size);
  if (side.mirror) flopInPlace(out);
  return out;
}

function patchValue(p: Patch | null | undefined, x: number, y: number, k: number, outside: number) {
  if (!p) return outside;
  const lx = x - p.x, ly = y - p.y;
  if (lx < 0 || ly < 0 || lx >= p.raster.width || ly >= p.raster.height) return outside;
  return p.raster.data[(ly * p.raster.width + lx) * p.raster.channels + k];
}

/**
 * Artboard position (continuous, un-mirrored artboard px) -> print area
 * fractions, exactly as prepareArtboard cuts the window, fits it and centres
 * it in the artboard. Null where the artboard is transparent.
 */
export function artboardToArea(surface: MockupSurface, side: MockupSide, area: PrintAreaGeometry, master: { width: number; height: number }) {
  const win = surfaceWindow(surface, side);
  const pxX = master.width / area.widthMm;
  const pxY = master.height / area.heightMm;
  const wx = Math.round(win.x * pxX), wy = Math.round(win.y * pxY);
  const ww = Math.max(1, Math.round(win.w * pxX)), wh = Math.max(1, Math.round(win.h * pxY));
  const { width: aw, height: ah } = surface.artboard;
  const sx = aw / ww, sy = ah / wh;
  const scale = surface.fit === "width" ? sx : surface.fit === "height" ? sy : surface.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
  const rw = Math.max(1, Math.round(ww * scale)), rh = Math.max(1, Math.round(wh * scale));
  const offX = Math.floor((rw - aw) / 2), offY = Math.floor((rh - ah) / 2);
  return (px: number, py: number): [number, number] | null => {
    const rx = px + offX, ry = py + offY;
    if (rx < 0 || ry < 0 || rx > rw || ry > rh) return null;
    let u = (wx + (rx * ww) / rw) / master.width;
    const v = (wy + (ry * wh) / rh) / master.height;
    if (v < 0 || v > 1) return null;
    if (area.wraps) u = ((u % 1) + 1) % 1;
    else if (u < 0 || u > 1) return null;
    return [u, v];
  };
}

/**
 * The per-pixel map for one side at `size`. Views with more than one visible
 * surface aren't supported by the client compositor yet (the storefront then
 * falls back to server-rendered previews).
 */
export function buildKitMap(
  loaded: LoadedView,
  side: MockupSide,
  printAreas: Record<string, PrintAreaGeometry>,
  masterSizes: Record<string, { width: number; height: number }>,
  size: number,
): { map: KitMap; surface: MockupSurface } {
  const { view } = loaded;
  const visible = view.surfaces.filter((s) => {
    const l = loaded.surfaces.get(s.key);
    return l?.uv && l.mask !== null;
  });
  if (visible.length !== 1) throw new KitUnsupportedError(`view ${view.key} has ${visible.length} visible surfaces; the browser preview supports exactly one`);
  const surface = visible[0];
  const l = loaded.surfaces.get(surface.key)!;
  const uvp = l.uv!;
  const area = printAreas[surface.printAreaKey];
  const master = masterSizes[surface.printAreaKey];
  if (!area || !master) throw new Error(`no geometry or master size for ${surface.printAreaKey}`);
  const toArea = artboardToArea(surface, side, area, master);
  const aw = surface.artboard.width, ah = surface.artboard.height;

  const target = sourceRegion(view, side.mirror);
  const f = target.width / size;
  const N = size;
  const cells = N * N;
  const U = new Float32Array(cells).fill(-1), V = new Float32Array(cells), C = new Float32Array(cells);
  const SR = new Float32Array(cells), SG = new Float32Array(cells), SB = new Float32Array(cells);
  let minX = N, minY = N, maxX = -1, maxY = -1;

  for (let oy = 0; oy < N; oy++) {
    const cy0 = target.y + Math.floor(oy * f), cy1 = target.y + Math.floor((oy + 1) * f);
    for (let ox = 0; ox < N; ox++) {
      // Output pixels are in the mirrored frame; read the un-mirrored canvas.
      const sx = side.mirror ? N - 1 - ox : ox;
      const cx0 = target.x + Math.floor(sx * f), cx1 = target.x + Math.floor((sx + 1) * f);
      let n = 0, wsum = 0, usum = 0, vsum = 0, ref = -1, sr = 0, sg = 0, sb = 0;
      for (let cy = cy0; cy < cy1; cy++) {
        for (let cx = cx0; cx < cx1; cx++) {
          n++;
          if (cx < uvp.box.x || cy < uvp.box.y || cx >= uvp.box.x + uvp.box.width || cy >= uvp.box.y + uvp.box.height) continue;
          const k = ((cy - uvp.box.y) * uvp.box.width + (cx - uvp.box.x)) * 2;
          const uRaw = uvp.uv[k];
          if (uRaw === UV_EMPTY) continue;
          const m = l.mask ? patchValue(l.mask, cx, cy, 0, 0) / 255 : 1;
          if (m <= 0) continue;
          let px = (uRaw / UV_SCALE) * aw;
          const py = (uvp.uv[k + 1] / UV_SCALE) * ah;
          if (side.mirror) px = aw - px;
          const uv = toArea(px, py);
          if (!uv) continue;
          let u = uv[0];
          if (area.wraps) {
            if (ref < 0) ref = u;
            else if (u - ref > 0.5) u -= 1;
            else if (ref - u > 0.5) u += 1;
          }
          let fr = 1, fg = 1, fb = 1;
          if (l.shading) {
            const sa = patchValue(l.shading, cx, cy, 3, 0) / 255;
            if (sa > 0) {
              fr = 1 - sa + (sa * patchValue(l.shading, cx, cy, 0, 255)) / 255;
              fg = 1 - sa + (sa * patchValue(l.shading, cx, cy, 1, 255)) / 255;
              fb = 1 - sa + (sa * patchValue(l.shading, cx, cy, 2, 255)) / 255;
            }
          }
          wsum += m;
          usum += u * m;
          vsum += uv[1] * m;
          sr += fr * m;
          sg += fg * m;
          sb += fb * m;
        }
      }
      if (wsum <= 0 || n === 0) continue;
      const i = oy * N + ox;
      let u = usum / wsum;
      if (area.wraps) u = ((u % 1) + 1) % 1;
      U[i] = u;
      V[i] = vsum / wsum;
      C[i] = wsum / n;
      SR[i] = sr / wsum;
      SG[i] = sg / wsum;
      SB[i] = sb / wsum;
      if (ox < minX) minX = ox;
      if (ox > maxX) maxX = ox;
      if (oy < minY) minY = oy;
      if (oy > maxY) maxY = oy;
    }
  }

  const box = maxX < 0 ? { x: 0, y: 0, width: 0, height: 0 } : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const map = emptyMap(N, box);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const s = (box.y + y) * N + box.x + x, d = y * box.width + x;
      const cov = Math.round(C[s] * 255);
      if (U[s] < 0 || cov === 0) continue;
      map.u[d] = Math.min(KIT_UV_SCALE, Math.round(U[s] * KIT_UV_SCALE));
      map.v[d] = Math.min(KIT_UV_SCALE, Math.round(V[s] * KIT_UV_SCALE));
      map.cov[d] = cov;
      map.shR[d] = Math.round(Math.min(1, SR[s]) * 255);
      map.shG[d] = Math.round(Math.min(1, SG[s]) * 255);
      map.shB[d] = Math.round(Math.min(1, SB[s]) * 255);
    }
  }
  return { map, surface };
}

/**
 * Width to draw the flat print area at in the browser so one area pixel is
 * about one preview pixel where the surface faces the camera (median step of
 * U between neighbouring preview pixels). Sampling a prefiltered area at that
 * density approximates the server's full-size render + downscale.
 */
export function kitArtWidth(map: KitMap, min = 256, max = 4096): number {
  const steps: number[] = [];
  const { width: bw, height: bh } = map.box;
  for (let y = 0; y < bh; y += 2) {
    for (let x = 0; x + 1 < bw; x += 2) {
      const i = y * bw + x;
      if (map.cov[i] < 250 || map.cov[i + 1] < 250) continue;
      let d = Math.abs(map.u[i + 1] - map.u[i]) / KIT_UV_SCALE;
      if (d > 0.5) d = 1 - d; // across the seam
      if (d > 0) steps.push(d);
    }
  }
  if (!steps.length) return Math.min(max, Math.max(min, 2048));
  steps.sort((a, b) => a - b);
  const median = steps[Math.floor(steps.length / 2)];
  return Math.min(max, Math.max(min, Math.round(1 / median)));
}
