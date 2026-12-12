// Pixel operations for the mockup engine. Pure code on typed arrays, no I/O,
// so it runs the same in tests, scripts and the worker.
//
// sharp decodes, resizes and encodes; these loops do what sharp cannot: the
// per-pixel UV warp and Photoshop-style blend modes in the exact layer order
// the mockup PSDs use (verified against the creator's previews in the pilot).
//
// Memory: layers are kept as patches (a raster plus its position on the
// canvas) cropped to where they hold data and to the part of the canvas that
// is exported, instead of full-canvas buffers. All blend maths is unchanged,
// so a cropped render is pixel-identical to a full-canvas one.

export interface Raster {
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  data: Uint8Array;
}

/** A raster placed on the canvas with its top-left at (x, y). */
export interface Patch {
  x: number;
  y: number;
  raster: Raster;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const UV_EMPTY = 65535;
export const UV_SCALE = 65534;

export function createRaster(width: number, height: number, channels: Raster["channels"]): Raster {
  return { width, height, channels, data: new Uint8Array(width * height * channels) };
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Intersection of two rects, or null when they do not overlap. */
export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width), y1 = Math.min(a.y + a.height, b.y + b.height);
  return x1 > x && y1 > y ? { x, y, width: x1 - x, height: y1 - y } : null;
}

const rectOf = (p: Patch): Rect => ({ x: p.x, y: p.y, width: p.raster.width, height: p.raster.height });

/**
 * How a layer is blended, which decides which of its pixels can change the
 * result: "gray" masks (value > 0), "alpha" (alpha > 0), "screen" (alpha > 0
 * and not black: screening black is a no-op), "multiply" (alpha > 0 and not
 * white: multiplying by white is a no-op).
 */
export type LayerRole = "gray" | "alpha" | "screen" | "multiply";

function significant(d: Uint8Array, i: number, n: number, role: LayerRole) {
  if (n === 1) return d[i] !== 0;
  if (n === 3) return true;
  if (d[i + 3] === 0) return false;
  if (role === "screen") return (d[i] | d[i + 1] | d[i + 2]) !== 0;
  if (role === "multiply") return (d[i] & d[i + 1] & d[i + 2]) !== 255;
  return true;
}

/** Bounds of the pixels that can change the result for `role`; null when none. */
export function significantBounds(r: Raster, role: LayerRole = "alpha"): Rect | null {
  if (r.channels === 3) return { x: 0, y: 0, width: r.width, height: r.height };
  const n = r.channels, d = r.data;
  let x0 = r.width, y0 = r.height, x1 = -1, y1 = -1;
  for (let y = 0; y < r.height; y++) {
    const row = y * r.width * n;
    let first = -1, last = -1;
    for (let x = 0; x < r.width; x++) if (significant(d, row + x * n, n, role)) { first = x; break; }
    if (first < 0) continue;
    for (let x = r.width - 1; x >= first; x--) if (significant(d, row + x * n, n, role)) { last = x; break; }
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Copies a rect (in the raster's own coordinates) into a new raster. */
export function cropRaster(r: Raster, rect: Rect): Raster {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > r.width || rect.y + rect.height > r.height) {
    throw new Error("crop rect outside raster");
  }
  const n = r.channels;
  const out = createRaster(rect.width, rect.height, n);
  const rowBytes = rect.width * n;
  for (let y = 0; y < rect.height; y++) {
    const s = ((rect.y + y) * r.width + rect.x) * n;
    out.data.set(r.data.subarray(s, s + rowBytes), y * rowBytes);
  }
  return out;
}

/**
 * Keeps only the significant part of a layer patch (see LayerRole).
 * Returns null when nothing in it can change the result.
 */
export function trimPatch(p: Patch, role: LayerRole): Patch | null {
  const sig = significantBounds(p.raster, role);
  if (!sig) return null;
  if (sig.x === 0 && sig.y === 0 && sig.width === p.raster.width && sig.height === p.raster.height) return p;
  return { x: p.x + sig.x, y: p.y + sig.y, raster: cropRaster(p.raster, sig) };
}

/** Full-canvas layer -> patch of what matters inside `region` (null if nothing). */
export function toPatch(r: Raster, region: Rect, role: LayerRole = "alpha"): Patch | null {
  const keep = intersect({ x: 0, y: 0, width: r.width, height: r.height }, region);
  if (!keep) return null;
  return trimPatch({ x: keep.x, y: keep.y, raster: cropRaster(r, keep) }, role);
}

/** A UV map cropped to its non-empty cells inside `region`. */
export interface UvPatch {
  box: Rect;
  uv: Uint16Array;
}

export function cropUv(uv: Uint16Array, box: Rect, region: Rect): UvPatch | null {
  if (uv.length !== box.width * box.height * 2) throw new Error("UV map does not match its box");
  const inRegion = intersect(box, region);
  if (!inRegion) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = inRegion.y; y < inRegion.y + inRegion.height; y++) {
    const row = (y - box.y) * box.width;
    for (let x = inRegion.x; x < inRegion.x + inRegion.width; x++) {
      if (uv[(row + x - box.x) * 2] === UV_EMPTY) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return null;
  const out: Rect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const data = new Uint16Array(out.width * out.height * 2);
  for (let y = 0; y < out.height; y++) {
    const s = ((out.y + y - box.y) * box.width + (out.x - box.x)) * 2;
    data.set(uv.subarray(s, s + out.width * 2), y * out.width * 2);
  }
  return { box: out, uv: data };
}

/** Photoshop "Solid Color" fill in Multiply mode, limited by a grayscale mask patch. */
export function multiplyFill(canvas: Patch, mask: Patch, rgb: [number, number, number]) {
  if (canvas.raster.channels !== 3 || mask.raster.channels !== 1) throw new Error("multiplyFill needs RGB canvas and gray mask");
  if (rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255) return;
  const area = intersect(rectOf(canvas), rectOf(mask));
  if (!area) return;
  const c = canvas.raster.data, m = mask.raster.data, cw = canvas.raster.width, mw = mask.raster.width;
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const a = m[(y - mask.y) * mw + (x - mask.x)] / 255;
      if (a === 0) continue;
      const p = ((y - canvas.y) * cw + (x - canvas.x)) * 3;
      for (let k = 0; k < 3; k++) c[p + k] = Math.round(c[p + k] * (1 - a + (a * rgb[k]) / 255));
    }
  }
}

function sampleBilinear(img: Raster, x: number, y: number, out: Float64Array) {
  const { data, width, height } = img;
  if (x < 0) x = 0; else if (x > width - 1) x = width - 1;
  if (y < 0) y = 0; else if (y > height - 1) y = height - 1;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const x1 = x0 + 1 < width ? x0 + 1 : x0, y1 = y0 + 1 < height ? y0 + 1 : y0;
  const i00 = (y0 * width + x0) * 4, i10 = (y0 * width + x1) * 4, i01 = (y1 * width + x0) * 4, i11 = (y1 * width + x1) * 4;
  for (let c = 0; c < 4; c++) {
    const a = data[i00 + c] * (1 - fx) + data[i10 + c] * fx;
    const b = data[i01 + c] * (1 - fx) + data[i11 + c] * fx;
    out[c] = a * (1 - fy) + b * fy;
  }
}

/** Value of a patch at canvas (x, y), channel k; `outside` when not covered. */
function at(p: Patch | undefined, x: number, y: number, k: number, outside: number) {
  if (!p) return outside;
  const lx = x - p.x, ly = y - p.y;
  if (lx < 0 || ly < 0 || lx >= p.raster.width || ly >= p.raster.height) return outside;
  return p.raster.data[(ly * p.raster.width + lx) * p.raster.channels + k];
}

export interface SurfaceLayers {
  /** RGBA artboard, already cut from the print area and fitted. */
  artboard: Raster;
  /** UV map (Uint16 u, v pairs) for its box on the canvas. */
  uv: UvPatch;
  /** Gray mask; pixels outside the patch count as 0 (no artwork). */
  mask?: Patch;
  /** RGBA shading multiplied over the artwork; outside the patch = no shading. */
  shading?: Patch;
}

/**
 * Draws one surface onto the RGB canvas patch: artwork through the UV map
 * (Normal), limited by the mask, with shading multiplied over the artwork only.
 */
export function drawSurface(canvas: Patch, s: SurfaceLayers) {
  if (canvas.raster.channels !== 3) throw new Error("canvas must be RGB");
  if (s.artboard.channels !== 4) throw new Error("artboard must be RGBA");
  if (s.mask && s.mask.raster.channels !== 1) throw new Error("mask must be gray");
  if (s.shading && s.shading.raster.channels !== 4) throw new Error("shading must be RGBA");
  const { box, uv } = s.uv;
  if (uv.length !== box.width * box.height * 2) throw new Error("UV map does not match its box");
  const area = intersect(rectOf(canvas), box);
  if (!area) return;
  const c = canvas.raster.data, cw = canvas.raster.width;
  const aw = s.artboard.width, ah = s.artboard.height;
  const px = new Float64Array(4);
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const k = ((y - box.y) * box.width + (x - box.x)) * 2;
      const u = uv[k];
      if (u === UV_EMPTY) continue;
      sampleBilinear(s.artboard, (u / UV_SCALE) * aw - 0.5, (uv[k + 1] / UV_SCALE) * ah - 0.5, px);
      let a = px[3] / 255;
      if (s.mask) a *= at(s.mask, x, y, 0, 0) / 255;
      if (a <= 0) continue;
      let r = px[0], g = px[1], b = px[2];
      if (s.shading) {
        const sa = at(s.shading, x, y, 3, 0) / 255;
        if (sa > 0) {
          r *= 1 - sa + (sa * at(s.shading, x, y, 0, 255)) / 255;
          g *= 1 - sa + (sa * at(s.shading, x, y, 1, 255)) / 255;
          b *= 1 - sa + (sa * at(s.shading, x, y, 2, 255)) / 255;
        }
      }
      const p = ((y - canvas.y) * cw + (x - canvas.x)) * 3;
      c[p] = Math.round(c[p] * (1 - a) + r * a);
      c[p + 1] = Math.round(c[p + 1] * (1 - a) + g * a);
      c[p + 2] = Math.round(c[p + 2] * (1 - a) + b * a);
    }
  }
}

/** Screen blend of an RGBA patch over the RGB canvas patch. */
export function screenLayer(canvas: Patch, layer: Patch) {
  if (canvas.raster.channels !== 3 || layer.raster.channels !== 4) throw new Error("screenLayer needs RGB canvas and RGBA layer");
  const area = intersect(rectOf(canvas), rectOf(layer));
  if (!area) return;
  const c = canvas.raster.data, l = layer.raster.data, cw = canvas.raster.width, lw = layer.raster.width;
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const q = ((y - layer.y) * lw + (x - layer.x)) * 4;
      const a = l[q + 3] / 255;
      if (a === 0) continue;
      const p = ((y - canvas.y) * cw + (x - canvas.x)) * 3;
      for (let k = 0; k < 3; k++) c[p + k] = Math.round(255 - ((255 - c[p + k]) * (255 - l[q + k] * a)) / 255);
    }
  }
}

export function applyLut(canvas: Raster, lut: ArrayLike<number>) {
  if (lut.length !== 256) throw new Error("LUT must have 256 entries");
  const c = canvas.data;
  const n = canvas.channels;
  for (let p = 0; p < c.length; p += n) {
    c[p] = lut[c[p]];
    if (n >= 3) { c[p + 1] = lut[c[p + 1]]; c[p + 2] = lut[c[p + 2]]; }
  }
}

/** Horizontal flip into a new raster, any channel count. */
export function flop(img: Raster): Raster {
  const out = createRaster(img.width, img.height, img.channels);
  out.data.set(img.data);
  flopInPlace(out);
  return out;
}

/** Horizontal flip without allocating a second image. */
export function flopInPlace(img: Raster) {
  const n = img.channels, w = img.width, d = img.data;
  for (let y = 0; y < img.height; y++) {
    const row = y * w * n;
    for (let x = 0, xr = w - 1; x < xr; x++, xr--) {
      const a = row + x * n, b = row + xr * n;
      for (let k = 0; k < n; k++) { const t = d[a + k]; d[a + k] = d[b + k]; d[b + k] = t; }
    }
  }
}

/**
 * Copies a horizontal window out of an RGBA image. With `wrap`, a window that
 * runs past the right edge continues from the left edge (mug wraps).
 */
export function cutWindow(img: Raster, x: number, y: number, width: number, height: number, wrap: boolean): Raster {
  if (img.channels !== 4) throw new Error("cutWindow needs RGBA");
  const out = createRaster(width, height, 4);
  for (let row = 0; row < height; row++) {
    const sy = y + row;
    if (sy < 0 || sy >= img.height) continue;
    for (let col = 0; col < width; col++) {
      let sx = x + col;
      if (wrap) sx = ((sx % img.width) + img.width) % img.width;
      else if (sx < 0 || sx >= img.width) continue;
      const s = (sy * img.width + sx) * 4, d = (row * width + col) * 4;
      out.data[d] = img.data[s];
      out.data[d + 1] = img.data[s + 1];
      out.data[d + 2] = img.data[s + 2];
      out.data[d + 3] = img.data[s + 3];
    }
  }
  return out;
}
