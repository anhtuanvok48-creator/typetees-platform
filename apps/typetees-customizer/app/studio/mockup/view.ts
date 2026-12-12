// Typetees Studio mockup views: the JSON that describes one mockup photo and
// how print areas are mapped onto it. Pure code, no I/O.
//
// Mockup views are presentation data only. They are never read by the order
// render job, and nothing rendered from them is ever a production file.
// See docs/typetees-studio/MUG_MOCKUP_PILOT.md §4.

export const MOCKUP_VIEW_VERSION = 1;

export const MOCKUP_LIMITS = {
  maxCanvasSide: 4096,
  maxArtboardSide: 4096,
  maxSurfaces: 4,
  maxColourFills: 8,
  maxSides: 4,
  minOutputSize: 256,
  maxOutputSize: 4096,
} as const;

export const VIEW_KINDS = ["front", "back", "angled", "detail", "model", "flat_lay"] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

export const FIT_MODES = ["width", "height", "contain", "cover"] as const;
export type FitMode = (typeof FIT_MODES)[number];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MmRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One printable region of the photo, fed by a window of a print area. */
export interface MockupSurface {
  key: string;
  printAreaKey: string;
  /** Part of the print area (mm, from its top-left) shown on this surface. */
  windowMm: MmRect;
  /** How the window is scaled into the artboard. */
  fit: FitMode;
  /** Size of the surface's artboard (the smart object content size). */
  artboard: { width: number; height: number };
  /** UV map: Uint16 (u, v) pairs for every pixel of `box`; 65535 = no artwork. */
  uv: { asset: string; box: Box };
  /** Grayscale mask, canvas size: where artwork may appear. */
  mask?: string;
  /** Shading multiplied over the artwork (RGBA, canvas size). */
  shading?: { asset: string; clipToArtwork: boolean };
}

/** A recolourable region (mug inside, handle, scene) drawn in multiply mode. */
export interface ColourFill {
  key: string;
  mask: string;
  /** Used when the render does not choose a colour. */
  defaultColour: string;
}

/** A presentation variant of the view, e.g. the other side of a mug. */
export interface MockupSide {
  key: string;
  /** Mirror the scene. The artwork is flipped first, so text still reads. */
  mirror: boolean;
  /** Per-surface window overrides (mm). */
  windowMm?: Record<string, Partial<MmRect>>;
}

export interface MockupViewConfig {
  version: typeof MOCKUP_VIEW_VERSION;
  key: string;
  label: string;
  kind: ViewKind;
  canvas: { width: number; height: number };
  background: string;
  highlights?: string;
  colourFills: ColourFill[];
  surfaces: MockupSurface[];
  /** Master curve applied last (256 entries). */
  curvesLut?: number[];
  /** Product bounds in the canvas, used to centre the square export. */
  subjectBox: [number, number, number, number];
  sides: MockupSide[];
  output: { size: number; format: "jpeg" | "webp"; quality: number };
  /** Where the view came from, for license traceability. */
  provenance: { source: string; license: string; fit?: Record<string, number | string> };
}

export class MockupViewError extends Error {}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const KEY = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ASSET = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

function fail(path: string, msg: string): never {
  throw new MockupViewError(`${path}: ${msg}`);
}

function obj(v: unknown, path: string): Obj {
  if (!isObj(v)) fail(path, "must be an object");
  return v;
}

function int(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) fail(path, `must be an integer from ${min} to ${max}`);
  return v;
}

function num(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail(path, `must be a number from ${min} to ${max}`);
  return v;
}

function str(v: unknown, path: string, re: RegExp): string {
  if (typeof v !== "string" || !re.test(v)) fail(path, "is not valid");
  return v;
}

function oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
  if (typeof v !== "string" || !options.includes(v as T)) fail(path, `must be one of ${options.join(", ")}`);
  return v as T;
}

function asset(v: unknown, path: string): string {
  const s = str(v, path, ASSET);
  if (s.includes("..")) fail(path, "must not contain '..'");
  return s;
}

function mmRect(v: unknown, path: string): MmRect {
  const o = obj(v, path);
  const r = {
    x: num(o.x, `${path}.x`, 0, 2000),
    y: num(o.y, `${path}.y`, 0, 2000),
    w: num(o.w, `${path}.w`, 1, 2000),
    h: num(o.h, `${path}.h`, 1, 2000),
  };
  return r;
}

function parseSurface(v: unknown, path: string, canvas: { width: number; height: number }): MockupSurface {
  const o = obj(v, path);
  const artboard = obj(o.artboard, `${path}.artboard`);
  const uv = obj(o.uv, `${path}.uv`);
  const box = obj(uv.box, `${path}.uv.box`);
  const b: Box = {
    x: int(box.x, `${path}.uv.box.x`, 0, canvas.width - 1),
    y: int(box.y, `${path}.uv.box.y`, 0, canvas.height - 1),
    width: int(box.width, `${path}.uv.box.width`, 1, canvas.width),
    height: int(box.height, `${path}.uv.box.height`, 1, canvas.height),
  };
  if (b.x + b.width > canvas.width || b.y + b.height > canvas.height) fail(`${path}.uv.box`, "must lie inside the canvas");
  let shading: MockupSurface["shading"];
  if (o.shading !== undefined) {
    const s = obj(o.shading, `${path}.shading`);
    shading = { asset: asset(s.asset, `${path}.shading.asset`), clipToArtwork: s.clipToArtwork !== false };
  }
  return {
    key: str(o.key, `${path}.key`, KEY),
    printAreaKey: str(o.printAreaKey, `${path}.printAreaKey`, KEY),
    windowMm: mmRect(o.windowMm, `${path}.windowMm`),
    fit: oneOf(o.fit ?? "width", `${path}.fit`, FIT_MODES),
    artboard: {
      width: int(artboard.width, `${path}.artboard.width`, 16, MOCKUP_LIMITS.maxArtboardSide),
      height: int(artboard.height, `${path}.artboard.height`, 16, MOCKUP_LIMITS.maxArtboardSide),
    },
    uv: { asset: asset(uv.asset, `${path}.uv.asset`), box: b },
    mask: o.mask === undefined ? undefined : asset(o.mask, `${path}.mask`),
    shading,
  };
}

/** Validates an untrusted view config. Throws MockupViewError with a path. */
export function parseMockupView(input: unknown): MockupViewConfig {
  const o = obj(input, "view");
  if (o.version !== MOCKUP_VIEW_VERSION) fail("view.version", `must be ${MOCKUP_VIEW_VERSION}`);
  const c = obj(o.canvas, "view.canvas");
  const canvas = {
    width: int(c.width, "view.canvas.width", 16, MOCKUP_LIMITS.maxCanvasSide),
    height: int(c.height, "view.canvas.height", 16, MOCKUP_LIMITS.maxCanvasSide),
  };

  if (!Array.isArray(o.surfaces) || o.surfaces.length < 1 || o.surfaces.length > MOCKUP_LIMITS.maxSurfaces) {
    fail("view.surfaces", `must have 1 to ${MOCKUP_LIMITS.maxSurfaces} surfaces`);
  }
  const surfaces = o.surfaces.map((s, i) => parseSurface(s, `view.surfaces[${i}]`, canvas));
  const surfaceKeys = new Set<string>();
  for (const s of surfaces) {
    if (surfaceKeys.has(s.key)) fail("view.surfaces", `duplicate key ${s.key}`);
    surfaceKeys.add(s.key);
  }

  const fillsIn = o.colourFills ?? [];
  if (!Array.isArray(fillsIn) || fillsIn.length > MOCKUP_LIMITS.maxColourFills) fail("view.colourFills", `at most ${MOCKUP_LIMITS.maxColourFills}`);
  const colourFills = fillsIn.map((f, i) => {
    const p = `view.colourFills[${i}]`;
    const fo = obj(f, p);
    return { key: str(fo.key, `${p}.key`, KEY), mask: asset(fo.mask, `${p}.mask`), defaultColour: str(fo.defaultColour ?? "#ffffff", `${p}.defaultColour`, HEX) };
  });
  if (new Set(colourFills.map((f) => f.key)).size !== colourFills.length) fail("view.colourFills", "duplicate key");

  let curvesLut: number[] | undefined;
  if (o.curvesLut !== undefined && o.curvesLut !== null) {
    if (!Array.isArray(o.curvesLut) || o.curvesLut.length !== 256) fail("view.curvesLut", "must have 256 entries");
    curvesLut = o.curvesLut.map((x, i) => int(x, `view.curvesLut[${i}]`, 0, 255));
  }

  const sb = o.subjectBox;
  if (!Array.isArray(sb) || sb.length !== 4) fail("view.subjectBox", "must be [x0, y0, x1, y1]");
  const subjectBox = [
    int(sb[0], "view.subjectBox[0]", 0, canvas.width),
    int(sb[1], "view.subjectBox[1]", 0, canvas.height),
    int(sb[2], "view.subjectBox[2]", 0, canvas.width),
    int(sb[3], "view.subjectBox[3]", 0, canvas.height),
  ] as [number, number, number, number];
  if (subjectBox[2] <= subjectBox[0] || subjectBox[3] <= subjectBox[1]) fail("view.subjectBox", "is empty");

  const sidesIn = o.sides ?? [{ key: "default", mirror: false }];
  if (!Array.isArray(sidesIn) || sidesIn.length < 1 || sidesIn.length > MOCKUP_LIMITS.maxSides) fail("view.sides", `must have 1 to ${MOCKUP_LIMITS.maxSides}`);
  const sides = sidesIn.map((s, i): MockupSide => {
    const p = `view.sides[${i}]`;
    const so = obj(s, p);
    let windowMm: MockupSide["windowMm"];
    if (so.windowMm !== undefined) {
      const w = obj(so.windowMm, `${p}.windowMm`);
      windowMm = {};
      for (const [k, v] of Object.entries(w)) {
        if (!surfaceKeys.has(k)) fail(`${p}.windowMm`, `unknown surface ${k}`);
        const r = obj(v, `${p}.windowMm.${k}`);
        const out: Partial<MmRect> = {};
        for (const f of ["x", "y", "w", "h"] as const) {
          if (r[f] !== undefined) out[f] = num(r[f], `${p}.windowMm.${k}.${f}`, f === "w" || f === "h" ? 1 : 0, 2000);
        }
        windowMm[k] = out;
      }
    }
    return { key: str(so.key, `${p}.key`, KEY), mirror: so.mirror === true, windowMm };
  });
  if (new Set(sides.map((s) => s.key)).size !== sides.length) fail("view.sides", "duplicate key");

  const out = obj(o.output ?? {}, "view.output");
  const prov = obj(o.provenance, "view.provenance");
  if (typeof prov.source !== "string" || !prov.source || typeof prov.license !== "string" || !prov.license) {
    fail("view.provenance", "needs source and license");
  }

  return {
    version: MOCKUP_VIEW_VERSION,
    key: str(o.key, "view.key", KEY),
    label: typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 80) : String(o.key),
    kind: oneOf(o.kind, "view.kind", VIEW_KINDS),
    canvas,
    background: asset(o.background, "view.background"),
    highlights: o.highlights === undefined ? undefined : asset(o.highlights, "view.highlights"),
    colourFills,
    surfaces,
    curvesLut,
    subjectBox,
    sides,
    output: {
      size: int(out.size ?? 2048, "view.output.size", MOCKUP_LIMITS.minOutputSize, MOCKUP_LIMITS.maxOutputSize),
      format: oneOf(out.format ?? "jpeg", "view.output.format", ["jpeg", "webp"] as const),
      quality: int(out.quality ?? 90, "view.output.quality", 1, 100),
    },
    provenance: {
      source: prov.source.slice(0, 300),
      license: prov.license.slice(0, 300),
      fit: isObj(prov.fit) ? (prov.fit as Record<string, number | string>) : undefined,
    },
  };
}

/** Window for a surface on a given side (side overrides win). */
export function surfaceWindow(surface: MockupSurface, side?: MockupSide): MmRect {
  return { ...surface.windowMm, ...(side?.windowMm?.[surface.key] ?? {}) };
}

/** Every asset key the view needs, for loading and hashing. */
export function viewAssetKeys(view: MockupViewConfig): string[] {
  const keys = new Set<string>([view.background]);
  if (view.highlights) keys.add(view.highlights);
  for (const f of view.colourFills) keys.add(f.mask);
  for (const s of view.surfaces) {
    keys.add(s.uv.asset);
    if (s.mask) keys.add(s.mask);
    if (s.shading) keys.add(s.shading.asset);
  }
  return [...keys].sort();
}
