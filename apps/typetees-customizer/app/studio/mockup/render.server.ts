// Typetees Studio mockup renderer: print-area masters + a mockup view -> a
// flattened product image. Presentation only: the output is never a print
// file and must be stored as kind MOCKUP_RENDER_KIND.

import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  applyLut,
  createRaster,
  cutWindow,
  drawSurface,
  flop,
  hexToRgb,
  multiplyFill,
  screenLayer,
  type Raster,
} from "./raster";
import { surfaceWindow, viewAssetKeys, type MockupSide, type MockupSurface, type MockupViewConfig } from "./view";

export const MOCKUP_ENGINE_VERSION = "mockup-engine/1";
export const MOCKUP_RENDER_KIND = "studio_mockup_render";

const MAX_INPUT_PIXELS = 60_000_000;

/** Reads one asset of a mockup view (local folder in scripts, private R2 later). */
export type AssetReader = (key: string) => Promise<Buffer>;

export interface LoadedView {
  view: MockupViewConfig;
  background: Raster;
  highlights?: Raster;
  fills: Map<string, Raster>;
  surfaces: Map<string, { uv: Uint16Array; mask?: Raster; shading?: Raster }>;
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

async function decode(buf: Buffer, channels: 1 | 3 | 4): Promise<Raster> {
  let p = sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS });
  if (channels === 4) p = p.ensureAlpha();
  else if (channels === 3) p = p.removeAlpha().toColourspace("srgb");
  else p = p.removeAlpha().toColourspace("b-w");
  const { data, info } = await p.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== channels) throw new Error(`decoded ${info.channels} channels, expected ${channels}`);
  return { width: info.width, height: info.height, channels, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

function expectSize(r: Raster, view: MockupViewConfig, key: string) {
  if (r.width !== view.canvas.width || r.height !== view.canvas.height) {
    throw new Error(`asset ${key} is ${r.width}x${r.height}, view canvas is ${view.canvas.width}x${view.canvas.height}`);
  }
}

function toUv(buf: Buffer, surface: MockupSurface): Uint16Array {
  const expected = surface.uv.box.width * surface.uv.box.height * 4;
  if (buf.byteLength !== expected) throw new Error(`UV map ${surface.uv.asset} has ${buf.byteLength} bytes, expected ${expected}`);
  const out = new Uint16Array(buf.byteLength / 2);
  for (let i = 0; i < out.length; i++) out[i] = buf.readUInt16LE(i * 2);
  return out;
}

/** Loads and decodes every asset a view needs. Cache the result per view. */
export async function loadView(view: MockupViewConfig, read: AssetReader): Promise<LoadedView> {
  const raw = new Map<string, Buffer>();
  for (const key of viewAssetKeys(view)) raw.set(key, await read(key));
  const assetShas = Object.fromEntries([...raw].map(([k, b]) => [k, sha256(b)]));
  const get = (k: string) => raw.get(k)!;

  const background = await decode(get(view.background), 3);
  expectSize(background, view, view.background);
  let highlights: Raster | undefined;
  if (view.highlights) {
    highlights = await decode(get(view.highlights), 4);
    expectSize(highlights, view, view.highlights);
  }
  const fills = new Map<string, Raster>();
  for (const f of view.colourFills) {
    const m = await decode(get(f.mask), 1);
    expectSize(m, view, f.mask);
    fills.set(f.key, m);
  }
  const surfaces: LoadedView["surfaces"] = new Map();
  for (const s of view.surfaces) {
    const entry: { uv: Uint16Array; mask?: Raster; shading?: Raster } = { uv: toUv(get(s.uv.asset), s) };
    if (s.mask) { entry.mask = await decode(get(s.mask), 1); expectSize(entry.mask, view, s.mask); }
    if (s.shading) { entry.shading = await decode(get(s.shading.asset), 4); expectSize(entry.shading, view, s.shading.asset); }
    surfaces.set(s.key, entry);
  }
  return { view, background, highlights, fills, surfaces, assetShas };
}

/**
 * Cuts the surface's mm window out of the print master and fits it into the
 * surface artboard (centred, transparent around it).
 */
export async function prepareArtboard(
  master: Raster,
  area: PrintAreaGeometry,
  surface: MockupSurface,
  side: MockupSide | undefined,
): Promise<Raster> {
  const win = surfaceWindow(surface, side);
  const pxX = master.width / area.widthMm;
  const pxY = master.height / area.heightMm;
  const wx = Math.round(win.x * pxX), wy = Math.round(win.y * pxY);
  const ww = Math.max(1, Math.round(win.w * pxX)), wh = Math.max(1, Math.round(win.h * pxY));
  const window = cutWindow(master, wx, wy, ww, wh, area.wraps === true);

  const { width: aw, height: ah } = surface.artboard;
  const sx = aw / ww, sy = ah / wh;
  const scale = surface.fit === "width" ? sx : surface.fit === "height" ? sy : surface.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
  const rw = Math.max(1, Math.round(ww * scale)), rh = Math.max(1, Math.round(wh * scale));
  const resized = await sharp(Buffer.from(window.data.buffer, window.data.byteOffset, window.data.byteLength), {
    raw: { width: ww, height: wh, channels: 4 },
  })
    .resize(rw, rh, { kernel: "lanczos3", fit: "fill" })
    .raw()
    .toBuffer();
  const fitted = cutWindow(
    { width: rw, height: rh, channels: 4, data: new Uint8Array(resized.buffer, resized.byteOffset, resized.byteLength) },
    Math.floor((rw - aw) / 2),
    Math.floor((rh - ah) / 2),
    aw,
    ah,
    false,
  );
  return side?.mirror ? flop(fitted) : fitted;
}

/** Square crop centred on the product, clamped to the canvas. */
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
  const decodedMasters = new Map<string, Raster>();
  const masterShas: Record<string, string> = {};
  const artboards = new Map<string, Raster>();
  for (const s of view.surfaces) {
    const area = input.printAreas[s.printAreaKey];
    const bytes = input.masters[s.printAreaKey];
    if (!area) throw new Error(`no geometry for print area ${s.printAreaKey}`);
    if (!bytes) throw new Error(`no master for print area ${s.printAreaKey}`);
    if (!decodedMasters.has(s.printAreaKey)) {
      decodedMasters.set(s.printAreaKey, await decode(bytes, 4));
      masterShas[s.printAreaKey] = sha256(bytes);
    }
    artboards.set(s.key, await prepareArtboard(decodedMasters.get(s.printAreaKey)!, area, s, side));
  }
  const t1 = performance.now();

  // Same order as the mockup PSDs: background, colour fills (multiply),
  // surfaces (artwork + clipped shading), highlights (screen), master curve.
  const canvas = createRaster(view.canvas.width, view.canvas.height, 3);
  canvas.data.set(loaded.background.data);
  for (const f of view.colourFills) multiplyFill(canvas, loaded.fills.get(f.key)!, hexToRgb(colours[f.key]));
  for (const s of view.surfaces) {
    const l = loaded.surfaces.get(s.key)!;
    drawSurface(canvas, { artboard: artboards.get(s.key)!, uv: l.uv, box: s.uv.box, mask: l.mask, shading: l.shading });
  }
  if (loaded.highlights) screenLayer(canvas, loaded.highlights);
  if (view.curvesLut) applyLut(canvas, view.curvesLut);
  const final = side.mirror ? flop(canvas) : canvas;
  const t2 = performance.now();

  let p = sharp(Buffer.from(final.data.buffer, final.data.byteOffset, final.data.byteLength), {
    raw: { width: final.width, height: final.height, channels: 3 },
  })
    .extract(squareCrop(view, side.mirror))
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
    sideKey: side.key,
    inputHash: mockupInputHash({ view, assetShas: loaded.assetShas, masterShas, printAreas: input.printAreas, sideKey: side.key, colours }),
    timings: { prepareMs: Math.round(t1 - t0), compositeMs: Math.round(t2 - t1), encodeMs: Math.round(t3 - t2) },
  };
}
