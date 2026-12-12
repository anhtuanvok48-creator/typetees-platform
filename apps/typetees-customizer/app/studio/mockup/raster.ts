// Pixel operations for the mockup engine. Pure code on typed arrays, no I/O,
// so it runs the same in tests, scripts and the worker.
//
// sharp decodes, resizes and encodes; these loops do what sharp cannot: the
// per-pixel UV warp and Photoshop-style blend modes in the exact layer order
// the mockup PSDs use (verified against the creator's previews in the pilot).

export interface Raster {
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  data: Uint8Array;
}

export const UV_EMPTY = 65535;
export const UV_SCALE = 65534;

export function createRaster(width: number, height: number, channels: Raster["channels"]): Raster {
  return { width, height, channels, data: new Uint8Array(width * height * channels) };
}

function assertSize(a: Raster, b: Raster, what: string) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`${what} is ${b.width}x${b.height}, expected ${a.width}x${a.height}`);
  }
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Photoshop "Solid Color" fill in Multiply mode, limited by a grayscale mask. */
export function multiplyFill(canvas: Raster, mask: Raster, rgb: [number, number, number]) {
  if (canvas.channels !== 3 || mask.channels !== 1) throw new Error("multiplyFill needs RGB canvas and gray mask");
  assertSize(canvas, mask, "fill mask");
  if (rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255) return;
  const c = canvas.data, m = mask.data;
  for (let i = 0, p = 0; i < m.length; i++, p += 3) {
    const a = m[i] / 255;
    if (a === 0) continue;
    for (let k = 0; k < 3; k++) c[p + k] = Math.round(c[p + k] * (1 - a + (a * rgb[k]) / 255));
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

export interface SurfaceLayers {
  /** RGBA artboard, already cut from the print area and fitted. */
  artboard: Raster;
  /** Uint16 (u, v) pairs for `box`. */
  uv: Uint16Array;
  box: { x: number; y: number; width: number; height: number };
  mask?: Raster;
  shading?: Raster;
}

/**
 * Draws one surface onto the RGB canvas: artwork through the UV map (Normal),
 * limited by the mask, with shading multiplied over the artwork only.
 */
export function drawSurface(canvas: Raster, s: SurfaceLayers) {
  if (canvas.channels !== 3) throw new Error("canvas must be RGB");
  if (s.artboard.channels !== 4) throw new Error("artboard must be RGBA");
  if (s.uv.length !== s.box.width * s.box.height * 2) throw new Error("UV map does not match its box");
  if (s.mask) { if (s.mask.channels !== 1) throw new Error("mask must be gray"); assertSize(canvas, s.mask, "mask"); }
  if (s.shading) { if (s.shading.channels !== 4) throw new Error("shading must be RGBA"); assertSize(canvas, s.shading, "shading"); }
  const { box, uv, artboard } = s;
  const W = canvas.width, c = canvas.data;
  const aw = artboard.width, ah = artboard.height;
  const px = new Float64Array(4);
  const mk = s.mask?.data, sh = s.shading?.data;
  for (let by = 0; by < box.height; by++) {
    const y = box.y + by;
    for (let bx = 0; bx < box.width; bx++) {
      const k = (by * box.width + bx) * 2;
      const u = uv[k];
      if (u === UV_EMPTY) continue;
      const i = y * W + box.x + bx;
      sampleBilinear(artboard, (u / UV_SCALE) * aw - 0.5, (uv[k + 1] / UV_SCALE) * ah - 0.5, px);
      let a = px[3] / 255;
      if (mk) a *= mk[i] / 255;
      if (a <= 0) continue;
      let r = px[0], g = px[1], b = px[2];
      if (sh) {
        const sa = sh[i * 4 + 3] / 255;
        r *= 1 - sa + (sa * sh[i * 4]) / 255;
        g *= 1 - sa + (sa * sh[i * 4 + 1]) / 255;
        b *= 1 - sa + (sa * sh[i * 4 + 2]) / 255;
      }
      const p = i * 3;
      c[p] = Math.round(c[p] * (1 - a) + r * a);
      c[p + 1] = Math.round(c[p + 1] * (1 - a) + g * a);
      c[p + 2] = Math.round(c[p + 2] * (1 - a) + b * a);
    }
  }
}

/** Screen blend of an RGBA layer over the RGB canvas. */
export function screenLayer(canvas: Raster, layer: Raster) {
  if (canvas.channels !== 3 || layer.channels !== 4) throw new Error("screenLayer needs RGB canvas and RGBA layer");
  assertSize(canvas, layer, "highlights");
  const c = canvas.data, l = layer.data;
  for (let i = 0, p = 0, q = 0; p < c.length; i++, p += 3, q += 4) {
    const a = l[q + 3] / 255;
    if (a === 0) continue;
    for (let k = 0; k < 3; k++) c[p + k] = Math.round(255 - ((255 - c[p + k]) * (255 - l[q + k] * a)) / 255);
  }
}

export function applyLut(canvas: Raster, lut: ArrayLike<number>) {
  if (lut.length !== 256) throw new Error("LUT must have 256 entries");
  const c = canvas.data;
  const n = canvas.channels === 4 ? 4 : canvas.channels;
  for (let p = 0; p < c.length; p += n) {
    c[p] = lut[c[p]];
    if (n >= 3) { c[p + 1] = lut[c[p + 1]]; c[p + 2] = lut[c[p + 2]]; }
  }
}

/** Horizontal flip, any channel count. */
export function flop(img: Raster): Raster {
  const out = createRaster(img.width, img.height, img.channels);
  const n = img.channels, w = img.width;
  for (let y = 0; y < img.height; y++) {
    const row = y * w * n;
    for (let x = 0; x < w; x++) {
      const s = row + x * n, d = row + (w - 1 - x) * n;
      for (let k = 0; k < n; k++) out.data[d + k] = img.data[s + k];
    }
  }
  return out;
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
