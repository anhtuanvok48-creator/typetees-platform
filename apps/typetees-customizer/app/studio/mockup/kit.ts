// Client-side Realistic Mockup Preview: the "mockup kit" format and the
// compositor that runs in the shopper's browser.
//
// The server (kit.server.ts) bakes one mockup view side, at preview size, into
//   - base:  the product photo with its colour fills (per variant colours),
//   - hl:    the highlights layer, premultiplied, applied in Screen mode,
//   - lut:   the master curve,
//   - map:   for every preview pixel the mug wraps, where it reads the flat
//            print area (U, V in fractions of the area, the curved/cylinder
//            warp, window, fit and mirroring already folded in), how much of
//            the pixel is covered (mask x UV coverage) and the shading to
//            multiply over the artwork.
// The browser then only has to draw the flat print area (artwork + the
// customer's text) and run compositeKit: the same layer order and blend maths
// as the server renderer (raster.ts drawSurface/screenLayer/applyLut), at
// preview resolution, with no request per keystroke.
//
// Pure: typed arrays only. Shared by the server (encode, parity tests) and the
// storefront bundle (decode, composite). Presentation only: nothing drawn here
// is ever a print file.

export const KIT_VERSION = 1;
export const KIT_MAGIC = 0x314b5454; // "TTK1" little endian
export const KIT_UV_EMPTY = 65535;
export const KIT_UV_SCALE = 65534;
const HEADER_BYTES = 16;

/** Per-pixel lookup for one side, limited to the bounding box of covered pixels. */
export interface KitMap {
  size: number;
  /** Bounding box (output px) of pixels with any artwork coverage. */
  box: { x: number; y: number; width: number; height: number };
  /** Area coordinates, 0..KIT_UV_SCALE; KIT_UV_EMPTY where nothing is drawn. */
  u: Uint16Array;
  v: Uint16Array;
  /** Coverage 0..255 (design mask x share of the pixel the surface covers). */
  cov: Uint8Array;
  /** Shading multipliers 0..255 (255 = no shading). */
  shR: Uint8Array;
  shG: Uint8Array;
  shB: Uint8Array;
}

/** Metadata the storefront reads first (JSON). Image parts are fetched by URL. */
export interface KitManifest {
  version: typeof KIT_VERSION;
  /** Changes whenever any input of the kit changes; part URLs include it. */
  key: string;
  size: number;
  area: { id: string; widthIn: number; heightIn: number; wraps: boolean };
  /** Pixel width the storefront should draw the flat print area at. */
  artWidth: number;
  /** Sides in display order; `highlights` says whether part=hl exists. */
  sides: { key: string; personalized: boolean; highlights: boolean }[];
  lut: number[] | null;
}

export function emptyMap(size: number, box: KitMap["box"]): KitMap {
  const n = box.width * box.height;
  const u = new Uint16Array(n).fill(KIT_UV_EMPTY);
  const v = new Uint16Array(n).fill(KIT_UV_EMPTY);
  return { size, box, u, v, cov: new Uint8Array(n), shR: new Uint8Array(n).fill(255), shG: new Uint8Array(n).fill(255), shB: new Uint8Array(n).fill(255) };
}

/**
 * Serializes a map (uncompressed; the server gzips it). U and V are stored as
 * per-row deltas, which makes the smooth warp compress well.
 */
export function encodeKitMap(m: KitMap): Uint8Array {
  const n = m.box.width * m.box.height;
  const out = new Uint8Array(HEADER_BYTES + n * 8);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, KIT_MAGIC, true);
  dv.setUint16(4, m.size, true);
  dv.setUint16(6, m.box.x, true);
  dv.setUint16(8, m.box.y, true);
  dv.setUint16(10, m.box.width, true);
  dv.setUint16(12, m.box.height, true);
  dv.setUint16(14, KIT_VERSION, true);
  let o = HEADER_BYTES;
  for (const plane of [m.u, m.v]) {
    for (let y = 0; y < m.box.height; y++) {
      let prev = 0;
      for (let x = 0; x < m.box.width; x++) {
        const val = plane[y * m.box.width + x];
        dv.setUint16(o, (val - prev) & 0xffff, true);
        prev = val;
        o += 2;
      }
    }
  }
  for (const plane of [m.cov, m.shR, m.shG, m.shB]) {
    out.set(plane, o);
    o += n;
  }
  return out;
}

export function decodeKitMap(bytes: Uint8Array): KitMap {
  if (bytes.byteLength < HEADER_BYTES) throw new Error("kit map is truncated");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== KIT_MAGIC) throw new Error("not a kit map");
  if (dv.getUint16(14, true) !== KIT_VERSION) throw new Error("unsupported kit map version");
  const size = dv.getUint16(4, true);
  const box = { x: dv.getUint16(6, true), y: dv.getUint16(8, true), width: dv.getUint16(10, true), height: dv.getUint16(12, true) };
  const n = box.width * box.height;
  if (bytes.byteLength !== HEADER_BYTES + n * 8) throw new Error("kit map has the wrong length");
  if (box.x + box.width > size || box.y + box.height > size) throw new Error("kit map box is outside the image");
  const m = emptyMap(size, box);
  let o = HEADER_BYTES;
  for (const plane of [m.u, m.v]) {
    for (let y = 0; y < box.height; y++) {
      let prev = 0;
      for (let x = 0; x < box.width; x++) {
        prev = (prev + dv.getUint16(o, true)) & 0xffff;
        plane[y * box.width + x] = prev;
        o += 2;
      }
    }
  }
  for (const plane of [m.cov, m.shR, m.shG, m.shB]) {
    plane.set(bytes.subarray(o, o + n));
    o += n;
  }
  return m;
}

/** RGBA pixels (canvas ImageData layout). */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface KitSide {
  map: KitMap;
  /** Photo with colour fills, RGBA size x size. */
  base: Rgba;
  /** Premultiplied highlights (RGB used, A ignored), or null. */
  hl: Rgba | null;
  lut: ArrayLike<number> | null;
}

/** Screen + curve for one channel value, as the server does after the surfaces. */
function finish(c: number, h: number, lut: ArrayLike<number> | null) {
  let v = h ? 255 - ((255 - c) * (255 - h)) / 255 : c;
  v = Math.round(v);
  return lut ? lut[v] : v;
}

/**
 * The parts of the preview that never change with the design (the photo
 * outside the print surface): base, highlights and curve. Compute once per
 * side and variant, then composite onto a copy of it.
 */
export function prepareStatic(side: KitSide): Uint8ClampedArray {
  const { base, hl, lut } = side;
  const out = new Uint8ClampedArray(base.width * base.height * 4);
  const b = base.data, h = hl?.data;
  for (let p = 0; p < out.length; p += 4) {
    out[p] = finish(b[p], h ? h[p] : 0, lut);
    out[p + 1] = finish(b[p + 1], h ? h[p + 1] : 0, lut);
    out[p + 2] = finish(b[p + 2], h ? h[p + 2] : 0, lut);
    out[p + 3] = 255;
  }
  return out;
}

/**
 * Draws the flat print area (`art`, RGBA, any resolution) through the map onto
 * `out` (a copy of prepareStatic's result, RGBA size x size). Only pixels in
 * the map's box are touched. Same maths as raster.ts drawSurface: bilinear
 * sample, Normal blend by artwork alpha x mask, shading multiplied over the
 * artwork, then highlights (Screen) and the master curve.
 */
export function compositeKit(side: KitSide, art: Rgba, wraps: boolean, out: Uint8ClampedArray) {
  const { map, base, hl, lut } = side;
  const S = map.size;
  const { x: bx, y: by, width: bw, height: bh } = map.box;
  const aw = art.width, ah = art.height, ad = art.data;
  const b = base.data, h = hl?.data;
  const su = aw / KIT_UV_SCALE, sv = ah / KIT_UV_SCALE;
  for (let row = 0; row < bh; row++) {
    for (let col = 0; col < bw; col++) {
      const i = row * bw + col;
      const cov = map.cov[i];
      const uu = map.u[i];
      if (cov === 0 || uu === KIT_UV_EMPTY) continue;
      // Bilinear sample of the area at (U, V), wrapping across the seam.
      let x = uu * su - 0.5, y = map.v[i] * sv - 0.5;
      if (y < 0) y = 0; else if (y > ah - 1) y = ah - 1;
      let x0: number, x1: number;
      if (wraps) {
        const xf = Math.floor(x);
        const fx0 = x - xf;
        x0 = ((xf % aw) + aw) % aw;
        x1 = x0 + 1 < aw ? x0 + 1 : 0;
        x = x0 + fx0;
      } else {
        if (x < 0) x = 0; else if (x > aw - 1) x = aw - 1;
        x0 = x | 0;
        x1 = x0 + 1 < aw ? x0 + 1 : x0;
      }
      const y0 = y | 0, y1 = y0 + 1 < ah ? y0 + 1 : y0;
      const fx = x - x0, fy = y - y0;
      const i00 = (y0 * aw + x0) * 4, i10 = (y0 * aw + x1) * 4, i01 = (y1 * aw + x0) * 4, i11 = (y1 * aw + x1) * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const A = ad[i00 + 3] * w00 + ad[i10 + 3] * w10 + ad[i01 + 3] * w01 + ad[i11 + 3] * w11;
      const a = (A / 255) * (cov / 255);
      if (a <= 0) continue;
      const R = ad[i00] * w00 + ad[i10] * w10 + ad[i01] * w01 + ad[i11] * w11;
      const G = ad[i00 + 1] * w00 + ad[i10 + 1] * w10 + ad[i01 + 1] * w01 + ad[i11 + 1] * w11;
      const B = ad[i00 + 2] * w00 + ad[i10 + 2] * w10 + ad[i01 + 2] * w01 + ad[i11 + 2] * w11;
      const p = ((by + row) * S + bx + col) * 4;
      const r = Math.round(b[p] * (1 - a) + ((R * map.shR[i]) / 255) * a);
      const g = Math.round(b[p + 1] * (1 - a) + ((G * map.shG[i]) / 255) * a);
      const bb = Math.round(b[p + 2] * (1 - a) + ((B * map.shB[i]) / 255) * a);
      out[p] = finish(r, h ? h[p] : 0, lut);
      out[p + 1] = finish(g, h ? h[p + 1] : 0, lut);
      out[p + 2] = finish(bb, h ? h[p + 2] : 0, lut);
    }
  }
}
