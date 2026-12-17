// Typetees Studio mockup renderer: print-area masters + a mockup view -> a
// flattened product image. Presentation only: the output is never a print
// file and must be stored as kind MOCKUP_RENDER_KIND.
//
// Memory (Milestone 1.1): only the part of the canvas that is exported (the
// square crop) is ever composited, and every layer is kept as a patch cropped
// to where it holds data inside that region. Output pixels are identical to
// compositing the full canvas and cropping afterwards.

import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  applyLut,
  createRaster,
  cropRaster,
  cropUv,
  cutWindow,
  drawSurface,
  flopInPlace,
  hexToRgb,
  multiplyFill,
  screenLayer,
  trimPatch,
  intersect,
  type LayerRole,
  type Patch,
  type Raster,
  type Rect,
  type UvPatch,
} from "./raster";
import { surfaceWindow, viewAssetKeys, type MockupSide, type MockupSurface, type MockupViewConfig } from "./view";

export const MOCKUP_ENGINE_VERSION = "mockup-engine/1";
export const MOCKUP_RENDER_KIND = "studio_mockup_render";

const MAX_INPUT_PIXELS = 60_000_000;

/** Reads one asset of a mockup view (local folder in scripts, private R2 later). */
export type AssetReader = (key: string) => Promise<Buffer>;

export interface LoadedSurface {
  /** Null when no UV cell of the surface falls inside the exported region. */
  uv: UvPatch | null;
  /** Undefined: no mask configured. Null: mask configured but empty here. */
  mask?: Patch | null;
  shading?: Patch | null;
}

export interface LoadedView {
  view: MockupViewConfig;
  /** Canvas region that any side can export (union of the side crops). */
  region: Rect;
  /** Background cropped to `region`. */
  background: Patch;
  highlights: Patch | null;
  fills: Map<string, Patch | null>;
  surfaces: Map<string, LoadedSurface>;
  /** sha256 of every asset, for the input hash. */
  assetShas: Record<string, string>;
}

export interface PrintAreaGeometry {
  widthMm: number;
  heightMm: number;
  /** The area wraps around the product (mug, tumbler): windows may cross the seam. */
  wraps?: boolean;
}

export interface MockupRenderInput {
  loaded: LoadedView;
  printAreas: Record<string, PrintAreaGeometry>;
  /** Print master per print-area key (PNG/JPEG bytes). Read only. */
  masters: Record<string, Buffer>;
  sideKey?: string;
  /** Colour per fill key, e.g. { handle: "#111318", inside: "#111318" }. */
  colours?: Record<string, string>;
}

export interface MockupRenderResult {
  image: Buffer;
  format: "jpeg" | "webp";
  width: number;
  height: number;
  sideKey: string;
  inputHash: string;
  timings: { prepareMs: number; compositeMs: number; encodeMs: number };
}

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

const asRaster = (data: Buffer, width: number, height: number, channels: Raster["channels"]): Raster => ({
  width,
  height,
  channels,
  data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
});

async function decode(buf: Buffer, channels: 1 | 3 | 4, extract?: Rect): Promise<Raster> {
  let p = sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS });
  if (extract) p = p.extract({ left: extract.x, top: extract.y, width: extract.width, height: extract.height });
  if (channels === 4) p = p.ensureAlpha();
  else if (channels === 3) p = p.removeAlpha().toColourspace("srgb");
  else p = p.removeAlpha().toColourspace("b-w");
  const { data, info } = await p.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== channels) throw new Error(`decoded ${info.channels} channels, expected ${channels}`);
  return asRaster(data, info.width, info.height, channels);
}

function expectCanvasSize(meta: { width?: number; height?: number }, view: MockupViewConfig, key: string) {
  if (meta.width !== view.canvas.width || meta.height !== view.canvas.height) {
    throw new Error(`asset ${key} is ${meta.width}x${meta.height}, view canvas is ${view.canvas.width}x${view.canvas.height}`);
  }
}

/**
 * Decodes only the part of a full-canvas layer inside `region` (sharp crops
 * while decoding, so no full-size copy is made), then trims it to the pixels
 * that can change the result.
 */
async function layerPatch(buf: Buffer, channels: 1 | 4, role: LayerRole, view: MockupViewConfig, key: string, region: Rect): Promise<Patch | null> {
  expectCanvasSize(await sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS }).metadata(), view, key);
  const keep = intersect({ x: 0, y: 0, width: view.canvas.width, height: view.canvas.height }, region);
  if (!keep) return null;
  return trimPatch({ x: keep.x, y: keep.y, raster: await decode(buf, channels, keep) }, role);
}

function uvView(buf: Buffer, surface: MockupSurface): Uint16Array {
  const expected = surface.uv.box.width * surface.uv.box.height * 4;
  if (buf.byteLength !== expected) throw new Error(`UV map ${surface.uv.asset} has ${buf.byteLength} bytes, expected ${expected}`);
  // Zero-copy when aligned on a little-endian host; the crop below copies only what is kept.
  if (buf.byteOffset % 2 === 0 && new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) {
    return new Uint16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
  }
  const out = new Uint16Array(buf.byteLength / 2);
  for (let i = 0; i < out.length; i++) out[i] = buf.readUInt16LE(i * 2);
  return out;
}

/** Square crop centred on the product, clamped to the canvas (output coordinates). */
export function squareCrop(view: MockupViewConfig, mirrored: boolean) {
  const { width, height } = view.canvas;
  const side = Math.min(width, height);
  let [x0, , x1] = view.subjectBox;
  const [, y0, , y1] = view.subjectBox;
  if (mirrored) [x0, x1] = [width - x1, width - x0];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return {
    left: Math.round(Math.min(Math.max(cx - side / 2, 0), width - side)),
    top: Math.round(Math.min(Math.max(cy - side / 2, 0), height - side)),
    width: side,
    height: side,
  };
}

/** The exported square for a side, in un-mirrored canvas coordinates. */
export function sourceRegion(view: MockupViewConfig, mirrored: boolean): Rect {
  const c = squareCrop(view, mirrored);
  return { x: mirrored ? view.canvas.width - c.left - c.width : c.left, y: c.top, width: c.width, height: c.height };
}

/** Union of the exported squares of every side of the view. */
export function exportRegion(view: MockupViewConfig): Rect {
  const rects = [...new Set(view.sides.map((s) => s.mirror))].map((m) => sourceRegion(view, m));
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.width)), y1 = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: x1 - x, height: y1 - y };
}

/**
 * Loads a view's assets, cropped to the region it can export. Layers are
 * decoded one at a time and the full-size copy is dropped right after
 * cropping. Cache the result per view while rendering its variants.
 */
export async function loadView(view: MockupViewConfig, read: AssetReader): Promise<LoadedView> {
  const region = exportRegion(view);
  const assetShas: Record<string, string> = {};
  const readAsset = async (key: string) => {
    const b = await read(key);
    assetShas[key] = sha256(b);
    return b;
  };

  const bgBytes = await readAsset(view.background);
  expectCanvasSize(await sharp(bgBytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata(), view, view.background);
  const background: Patch = { x: region.x, y: region.y, raster: await decode(bgBytes, 3, region) };

  const highlights = view.highlights ? await layerPatch(await readAsset(view.highlights), 4, "screen", view, view.highlights, region) : null;

  const fills = new Map<string, Patch | null>();
  for (const f of view.colourFills) fills.set(f.key, await layerPatch(await readAsset(f.mask), 1, "gray", view, f.mask, region));

  const surfaces = new Map<string, LoadedSurface>();
  for (const s of view.surfaces) {
    const uv = cropUv(uvView(await readAsset(s.uv.asset), s), s.uv.box, region);
    // Mask and shading only matter where the UV map draws artwork.
    const where = uv ? uv.box : { x: 0, y: 0, width: 0, height: 0 };
    const entry: LoadedSurface = { uv };
    if (s.mask) entry.mask = await layerPatch(await readAsset(s.mask), 1, "gray", view, s.mask, where);
    if (s.shading) entry.shading = await layerPatch(await readAsset(s.shading.asset), 4, "multiply", view, s.shading.asset, where);
    surfaces.set(s.key, entry);
  }
  // Every asset was read (and hashed) above, including layers that turned out empty here.
  for (const key of viewAssetKeys(view)) if (!assetShas[key]) throw new Error(`asset ${key} was not loaded`);

  return { view, region, background, highlights, fills, surfaces, assetShas };
}

/**
 * Cuts the surface's mm window out of the print master and fits it into the
 * surface artboard (centred, transparent around it). The master bytes are
 * only read.
 */
export async function prepareArtboard(
  masterBytes: Buffer,
  masterSize: { width: number; height: number },
  area: PrintAreaGeometry,
  surface: MockupSurface,
  side: MockupSide | undefined,
): Promise<Raster> {
  const win = surfaceWindow(surface, side);
  const pxX = masterSize.width / area.widthMm;
  const pxY = masterSize.height / area.heightMm;
  const wx = Math.round(win.x * pxX), wy = Math.round(win.y * pxY);
  const ww = Math.max(1, Math.round(win.w * pxX)), wh = Math.max(1, Math.round(win.h * pxY));

  const { width: aw, height: ah } = surface.artboard;
  const sx = aw / ww, sy = ah / wh;
  const scale = surface.fit === "width" ? sx : surface.fit === "height" ? sy : surface.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
  const rw = Math.max(1, Math.round(ww * scale)), rh = Math.max(1, Math.round(wh * scale));

  const inside = wx >= 0 && wy >= 0 && wx + ww <= masterSize.width && wy + wh <= masterSize.height;
  let resized: Buffer;
  if (inside) {
    // Common case: sharp crops and resizes straight from the encoded master.
    resized = await sharp(masterBytes, { limitInputPixels: MAX_INPUT_PIXELS })
      .ensureAlpha()
      .extract({ left: wx, top: wy, width: ww, height: wh })
      .resize(rw, rh, { kernel: "lanczos3", fit: "fill" })
      .raw()
      .toBuffer();
  } else {
    // Window crosses the seam (or the edge): cut it from the decoded master.
    const window = cutWindow(await decode(masterBytes, 4), wx, wy, ww, wh, area.wraps === true);
    resized = await sharp(Buffer.from(window.data.buffer, window.data.byteOffset, window.data.byteLength), {
      raw: { width: ww, height: wh, channels: 4 },
    })
      .resize(rw, rh, { kernel: "lanczos3", fit: "fill" })
      .raw()
      .toBuffer();
  }
  const fitted = cutWindow(asRaster(resized, rw, rh, 4), Math.floor((rw - aw) / 2), Math.floor((rh - ah) / 2), aw, ah, false);
  if (side?.mirror) flopInPlace(fitted);
  return fitted;
}

export function mockupInputHash(input: {
  view: MockupViewConfig;
  assetShas: Record<string, string>;
  masterShas: Record<string, string>;
  printAreas: Record<string, PrintAreaGeometry>;
  sideKey: string;
  colours: Record<string, string>;
}) {
  const sorted = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  return sha256(
    JSON.stringify({
      engine: MOCKUP_ENGINE_VERSION,
      view: input.view,
      assets: sorted(input.assetShas),
      masters: sorted(input.masterShas),
      printAreas: sorted(input.printAreas),
      side: input.sideKey,
      colours: sorted(input.colours),
    }),
  );
}

export async function renderMockup(input: MockupRenderInput): Promise<MockupRenderResult> {
  const c = await compositeMockup(input);
  const { view } = input.loaded;
  const canvasRaster = c.raster;
  const t2 = performance.now();
  let p = sharp(Buffer.from(canvasRaster.data.buffer, canvasRaster.data.byteOffset, canvasRaster.data.byteLength), {
    raw: { width: canvasRaster.width, height: canvasRaster.height, channels: 3 },
  })
    .resize(view.output.size, view.output.size, { kernel: "lanczos3" })
    .toColourspace("srgb");
  p = view.output.format === "webp" ? p.webp({ quality: view.output.quality }) : p.jpeg({ quality: view.output.quality, mozjpeg: true });
  const image = await p.toBuffer();
  const t3 = performance.now();

  return {
    image,
    format: view.output.format,
    width: view.output.size,
    height: view.output.size,
    sideKey: c.sideKey,
    inputHash: c.inputHash,
    timings: { prepareMs: c.prepareMs, compositeMs: c.compositeMs, encodeMs: Math.round(t3 - t2) },
  };
}

/**
 * The composited square (RGB, native canvas resolution) before resizing and
 * encoding. renderMockup encodes it; tests compare against it directly.
 */
export async function compositeMockup(input: MockupRenderInput) {
  const { loaded } = input;
  const { view } = loaded;
  const side = input.sideKey ? view.sides.find((s) => s.key === input.sideKey) : view.sides[0];
  if (!side) throw new Error(`view ${view.key} has no side ${input.sideKey}`);

  const colours: Record<string, string> = {};
  for (const f of view.colourFills) {
    const c = input.colours?.[f.key] ?? f.defaultColour;
    if (!/^#[0-9a-fA-F]{6}$/.test(c)) throw new Error(`colour for ${f.key} must be #RRGGBB`);
    colours[f.key] = c.toLowerCase();
  }

  const t0 = performance.now();
  const masterShas: Record<string, string> = {};
  const masterSizes = new Map<string, { width: number; height: number }>();
  const artboards = new Map<string, Raster>();
  for (const s of view.surfaces) {
    const area = input.printAreas[s.printAreaKey];
    const bytes = input.masters[s.printAreaKey];
    if (!area) throw new Error(`no geometry for print area ${s.printAreaKey}`);
    if (!bytes) throw new Error(`no master for print area ${s.printAreaKey}`);
    if (!masterSizes.has(s.printAreaKey)) {
      const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
      if (!meta.width || !meta.height) throw new Error(`master for ${s.printAreaKey} has no size`);
      masterSizes.set(s.printAreaKey, { width: meta.width, height: meta.height });
      masterShas[s.printAreaKey] = sha256(bytes);
    }
    const l = loaded.surfaces.get(s.key);
    if (!l?.uv || l.mask === null) continue; // nothing of this surface is visible in the export
    artboards.set(s.key, await prepareArtboard(bytes, masterSizes.get(s.printAreaKey)!, area, s, side));
  }
  const t1 = performance.now();

  // Same order as the mockup PSDs: background, colour fills (multiply),
  // surfaces (artwork + clipped shading), highlights (screen), master curve.
  // Only this side's exported square is composited.
  const target = sourceRegion(view, side.mirror);
  const bg = loaded.background;
  const canvasRaster =
    target.x === bg.x && target.y === bg.y && target.width === bg.raster.width && target.height === bg.raster.height
      ? (() => { const r = createRaster(target.width, target.height, 3); r.data.set(bg.raster.data); return r; })()
      : cropRaster(bg.raster, { x: target.x - bg.x, y: target.y - bg.y, width: target.width, height: target.height });
  const canvas: Patch = { x: target.x, y: target.y, raster: canvasRaster };
  for (const f of view.colourFills) {
    const m = loaded.fills.get(f.key);
    if (m) multiplyFill(canvas, m, hexToRgb(colours[f.key]));
  }
  for (const s of view.surfaces) {
    const l = loaded.surfaces.get(s.key)!;
    const artboard = artboards.get(s.key);
    if (!artboard || !l.uv) continue;
    drawSurface(canvas, { artboard, uv: l.uv, mask: l.mask ?? undefined, shading: l.shading ?? undefined });
  }
  artboards.clear();
  if (loaded.highlights) screenLayer(canvas, loaded.highlights);
  if (view.curvesLut) applyLut(canvasRaster, view.curvesLut);
  if (side.mirror) flopInPlace(canvasRaster);
  const t2 = performance.now();
  return {
    raster: canvasRaster,
    sideKey: side.key,
    inputHash: mockupInputHash({ view, assetShas: loaded.assetShas, masterShas, printAreas: input.printAreas, sideKey: side.key, colours }),
    prepareMs: Math.round(t1 - t0),
    compositeMs: Math.round(t2 - t1),
  };
}
