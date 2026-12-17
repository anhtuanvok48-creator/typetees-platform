// Realistic Mockup Preview for the storefront: the customer's personalization
// drawn on the product photo by the Studio mockup engine, on request.
//
// Presentation only. Nothing is stored (no GeneratedMockup row, no file), the
// approved master is only read, and the personalization goes through the same
// validation as a customer save (sampleLayers / buildZoneDesign). Results are
// kept in a small in-memory cache, and renders run at most two at a time so a
// burst of previews can't starve the app.

import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { KIT_VERSION, encodeKitMap, type KitManifest, type KitMap } from "../studio/mockup/kit";
import { buildKitBase, buildKitHighlights, buildKitMap, kitArtWidth, kitSize, KitUnsupportedError } from "../studio/mockup/kit.server";
import db from "../db.server";
import { loadView, MOCKUP_ENGINE_VERSION, renderMockup, type LoadedView, type PrintAreaGeometry } from "../studio/mockup/render.server";
import { surfaceWindow, type MockupViewConfig } from "../studio/mockup/view";
import { personalizeMasters, sampleLayers } from "../studio/mockup/personalize.server";
import type { PersonalizationZone, PrintArea } from "../customizer/schema";
import { canonicalJson } from "./snapshots.server";
import { effectiveColours, lockedSources, parseStoredView, printSetup, readVerified } from "./studio-mockups.server";

/** Images per preview: the first view of the mug, personalized side first. */
export const LIVE_MOCKUP_MAX_IMAGES = 2;
/** Longest side of the image sent to the storefront. */
export const LIVE_MOCKUP_SIZE = 1000;
const MAX_CONCURRENT = 2;
const MAX_WAITING = 8;
const IMAGE_CACHE_MAX = 120;
const CONTEXT_CACHE_MAX = 3;
const MASTER_CACHE_MAX = 24;

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

export class LiveMockupError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = { error: message },
  ) {
    super(message);
    this.name = "LiveMockupError";
  }
}

// ---------------------------------------------------------------------------
// Small LRU caches (per app instance)
// ---------------------------------------------------------------------------

class Lru<V> {
  private map = new Map<string, V>();
  constructor(private readonly max: number) {}
  get(key: string) {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key: string, value: V) {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
  delete(key: string) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}

/** Caches a promise, and forgets it if it fails so the next call retries. */
function remember<V>(cache: Lru<Promise<V>>, key: string, make: () => Promise<V>): Promise<V> {
  const hit = cache.get(key);
  if (hit) return hit;
  const p = make();
  cache.set(key, p);
  p.catch(() => {
    if (cache.get(key) === p) cache.delete(key);
  });
  return p;
}

interface LiveSide {
  viewKey: string;
  sideKey: string;
  /** True when a personalization zone shows on this side. */
  personalized: boolean;
}

interface LiveContext {
  key: string;
  view: MockupViewConfig;
  loaded: LoadedView;
  printAreas: Record<string, PrintAreaGeometry>;
  masters: Record<string, Buffer>;
  masterSizes: Record<string, { width: number; height: number }>;
  areas: PrintArea[];
  zones: PersonalizationZone[];
  dpi: number;
  sides: LiveSide[];
  /** Shopify variant GID -> colours for the view's fills. */
  coloursByVariant: Map<string, Record<string, string>>;
  defaultColours: Record<string, string>;
}

const contexts = new Lru<Promise<LiveContext>>(CONTEXT_CACHE_MAX);
const personalized = new Lru<Promise<Record<string, Buffer>>>(MASTER_CACHE_MAX);
const images = new Lru<Promise<Buffer>>(IMAGE_CACHE_MAX);

export function resetLiveMockupCaches() {
  contexts.clear();
  personalized.clear();
  images.clear();
}

// ---------------------------------------------------------------------------
// Concurrency gate
// ---------------------------------------------------------------------------

let running = 0;
const waiting: (() => void)[] = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_WAITING) throw new LiveMockupError(503, "Previews are busy. Try again in a moment.", { error: "busy" });
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// ---------------------------------------------------------------------------
// Context: which Studio sources feed this product
// ---------------------------------------------------------------------------

async function findSources(shop: string, productId: string) {
  const template = await db.customizerTemplate.findUnique({
    where: { shop_productId: { shop, productId } },
    include: { productApplications: { where: { mockupTemplateId: { not: null } }, orderBy: { updatedAt: "desc" }, take: 1 } },
  });
  if (!template?.enabled || !template.artworkVersionId) return null;
  const version = await db.artworkVersion.findUnique({ where: { id: template.artworkVersionId }, select: { id: true, productBaseId: true } });
  if (!version) return null;
  let mockupTemplateId = template.productApplications[0]?.mockupTemplateId ?? null;
  if (!mockupTemplateId) {
    const mt = await db.mockupTemplate.findFirst({
      where: { shop, productBaseId: version.productBaseId, status: "active", lockedAt: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    mockupTemplateId = mt?.id ?? null;
  }
  if (!mockupTemplateId) return null;
  return { template, artworkVersionId: version.id, mockupTemplateId };
}

/** Sides of the view in display order: those showing a personalization zone first. */
export function orderSides(view: MockupViewConfig, areas: PrintArea[], zones: PersonalizationZone[]): LiveSide[] {
  const sides = view.sides.map((side, i) => {
    const shows = zones.some((z) => {
      const area = areas.find((a) => a.id === z.areaId);
      if (!area) return false;
      const cx = (z.box.x + z.box.width / 2) * area.widthIn * 25.4;
      const cy = (z.box.y + z.box.height / 2) * area.heightIn * 25.4;
      const areaW = area.widthIn * 25.4;
      return view.surfaces.some((s) => {
        if (s.printAreaKey !== z.areaId) return false;
        const w = surfaceWindow(s, side);
        if (cy < w.y || cy > w.y + w.h) return false;
        // Windows of a wrapped area may cross the seam.
        const x = cx < w.x ? cx + areaW : cx;
        return x >= w.x && x <= w.x + w.w;
      });
    });
    return { side: { viewKey: view.key, sideKey: side.key, personalized: shows }, i };
  });
  return sides.sort((a, b) => Number(b.side.personalized) - Number(a.side.personalized) || a.i - b.i).map((s) => s.side);
}

async function buildContext(shop: string, src: NonNullable<Awaited<ReturnType<typeof findSources>>>): Promise<LiveContext> {
  const { version, template: mockupTemplate } = await lockedSources(shop, src.artworkVersionId, src.mockupTemplateId);
  const viewRow = mockupTemplate.views[0];
  if (!viewRow) throw new LiveMockupError(404, "This product has no mockup views.");
  const view = parseStoredView(viewRow);
  const { compiled, printAreas, masters: masterLayers } = printSetup(version);

  const assets = new Map(viewRow.assets.map((a) => [a.assetKey, a.file]));
  const loaded = await loadView(view, async (key) => {
    const file = assets.get(key);
    if (!file) throw new Error(`asset ${key} is not attached to view ${viewRow.key}`);
    return readVerified(file, `Mockup asset ${viewRow.key}/${key}`);
  });
  const masters: Record<string, Buffer> = {};
  for (const s of view.surfaces) {
    const layer = masterLayers.get(s.printAreaKey);
    if (!layer) throw new Error(`no master for area ${s.printAreaKey}`);
    masters[s.printAreaKey] ??= await readVerified(layer.file, `Artwork master ${s.printAreaKey}`);
  }
  const masterSizes: Record<string, { width: number; height: number }> = {};
  for (const [k, b] of Object.entries(masters)) {
    const meta = await sharp(b).metadata();
    masterSizes[k] = { width: meta.width ?? 0, height: meta.height ?? 0 };
  }

  // Shopify variant -> product base variant -> fill colours.
  const baseVariants = new Map(version.productBase.variants.map((v) => [v.id, v]));
  const map = (src.template.studioVariantMap ?? {}) as Record<string, string>;
  const coloursByVariant = new Map<string, Record<string, string>>();
  for (const [variantGid, baseVariantId] of Object.entries(map)) {
    const bv = baseVariants.get(baseVariantId);
    if (bv?.enabled) coloursByVariant.set(variantGid, effectiveColours(view, bv.mockupColours));
  }
  const firstEnabled = [...baseVariants.values()].filter((v) => v.enabled).sort((a, b) => a.sortOrder - b.sortOrder)[0];

  return {
    key: contextKey(src),
    view,
    loaded,
    printAreas,
    masters,
    masterSizes,
    areas: compiled.areas,
    zones: compiled.zones,
    dpi: compiled.dpi,
    sides: orderSides(view, compiled.areas, compiled.zones).slice(0, LIVE_MOCKUP_MAX_IMAGES),
    coloursByVariant,
    defaultColours: effectiveColours(view, firstEnabled?.mockupColours),
  };
}

function contextKey(src: NonNullable<Awaited<ReturnType<typeof findSources>>>) {
  return `${src.template.id}|${src.template.updatedAt.toISOString()}|${src.artworkVersionId}|${src.mockupTemplateId}`;
}

async function getContext(shop: string, productId: string): Promise<LiveContext | null> {
  const src = await findSources(shop, productId);
  if (!src) return null;
  return remember(contexts, contextKey(src), () => withSlot(() => buildContext(shop, src)));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Whether a realistic preview exists for the product, and how many images it has. */
export async function liveMockupInfo(shop: string, productId: string) {
  const src = await findSources(shop, productId);
  if (!src) return { available: false, images: 0 };
  return { available: true, images: LIVE_MOCKUP_MAX_IMAGES };
}

export interface LiveMockupRequest {
  shop: string;
  productId: string;
  variantId: string | null;
  /** Image index (0 = personalized side). */
  index: number;
  fields: Record<string, string>;
  /**
   * Live stage while the shopper types: blank or invalid values are left out
   * (that zone shows empty) instead of failing the request.
   */
  draft?: boolean;
}

/** Zones and sample for a draft render: nothing required, invalid values dropped. */
export function draftSample(zones: PersonalizationZone[], areas: PrintArea[], fields: Record<string, string>) {
  const relaxed = zones.map((z) => ({ ...z, required: false }));
  const kept: Record<string, string> = {};
  for (const z of relaxed) {
    const v = fields[z.id];
    if (typeof v !== "string" || !v.trim()) continue;
    try {
      sampleLayers([z], areas, { [z.id]: v });
      kept[z.id] = v;
    } catch {
      // invalid value: this zone stays empty in the draft
    }
  }
  return { zones: relaxed, sample: sampleLayers(relaxed, areas, kept).fields };
}

export async function renderLiveMockup(req: LiveMockupRequest): Promise<{ image: Buffer; mimeType: string; etag: string }> {
  const ctx = await getContext(req.shop, req.productId);
  if (!ctx) throw new LiveMockupError(404, "A realistic preview isn't available for this product.", { error: "unavailable" });
  const side = ctx.sides[req.index];
  if (!side) throw new LiveMockupError(404, "No such preview image.", { error: "unavailable" });

  // Same rules as saving a design; normalized values hash equally.
  let sample: Record<string, string>;
  let zones = ctx.zones;
  try {
    if (req.draft) ({ zones, sample } = draftSample(ctx.zones, ctx.areas, req.fields));
    else sample = sampleLayers(ctx.zones, ctx.areas, req.fields).fields;
  } catch (err) {
    const errors = (err as { errors?: Record<string, string> }).errors ?? {};
    throw new LiveMockupError(422, "Check your personalization.", { error: "invalid", errors });
  }

  const colours = (req.variantId && ctx.coloursByVariant.get(req.variantId)) || ctx.defaultColours;
  const key = sha256(canonicalJson({ engine: MOCKUP_ENGINE_VERSION, ctx: ctx.key, side, colours, sample, size: LIVE_MOCKUP_SIZE }));

  const image = await remember(images, key, async () => {
    const masterKey = sha256(canonicalJson({ ctx: ctx.key, sample }));
    const masters = await remember(personalized, masterKey, () =>
      withSlot(() => personalizeMasters({ areas: ctx.areas, zones, dpi: ctx.dpi, masters: ctx.masters, sample })),
    );
    return withSlot(async () => {
      const result = await renderMockup({ loaded: ctx.loaded, printAreas: ctx.printAreas, masters, sideKey: side.sideKey, colours });
      return sharp(result.image).resize(LIVE_MOCKUP_SIZE, LIVE_MOCKUP_SIZE, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
    });
  });
  return { image, mimeType: "image/jpeg", etag: `"${key.slice(0, 32)}"` };
}

// ---------------------------------------------------------------------------
// Client-side preview kit (see app/studio/mockup/kit.ts)
// ---------------------------------------------------------------------------
//
// Instead of a server render per edit, the storefront downloads this kit once
// per product (and one base image per variant colour) and composites the
// customer's personalization in the browser. The server render above stays as
// the fallback for browsers that can't run the kit.

/** Longest side of the browser preview. */
export const LIVE_KIT_SIZE = 1000;
const KIT_CACHE_MAX = 8;

interface BuiltKitSide {
  map: KitMap;
  mapBytes: Buffer;
  hl: Buffer | null;
  areaKey: string;
}
interface BuiltKit {
  manifest: KitManifest;
  sides: BuiltKitSide[];
  art: Buffer;
}

const kits = new Lru<Promise<BuiltKit>>(KIT_CACHE_MAX);
const kitBases = new Lru<Promise<Buffer>>(KIT_CACHE_MAX * 6);

export function resetLiveKitCaches() {
  kits.clear();
  kitBases.clear();
}

const kitKey = (ctx: LiveContext) => sha256(`${KIT_VERSION}|${MOCKUP_ENGINE_VERSION}|${ctx.key}`).slice(0, 24);

async function buildKit(ctx: LiveContext): Promise<BuiltKit> {
  const sides: BuiltKitSide[] = [];
  let areaKey = "";
  let artWidth = 0;
  let size = LIVE_KIT_SIZE;
  for (const s of ctx.sides) {
    const side = ctx.view.sides.find((x) => x.key === s.sideKey)!;
    size = kitSize(ctx.loaded, side, LIVE_KIT_SIZE);
    const { map, surface } = buildKitMap(ctx.loaded, side, ctx.printAreas, ctx.masterSizes, size);
    if (areaKey && areaKey !== surface.printAreaKey) throw new KitUnsupportedError("sides show different print areas");
    areaKey = surface.printAreaKey;
    artWidth = Math.max(artWidth, kitArtWidth(map));
    const hl = await buildKitHighlights(ctx.loaded, side, size);
    const hlPng = hl ? await sharp(Buffer.from(hl.data.buffer, hl.data.byteOffset, hl.data.byteLength), { raw: { width: hl.width, height: hl.height, channels: 3 } }).jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer() : null;
    sides.push({ map, mapBytes: gzipSync(encodeKitMap(map), { level: 9 }), hl: hlPng, areaKey });
  }
  const area = ctx.areas.find((a) => a.id === areaKey);
  const geometry = ctx.printAreas[areaKey];
  if (!area || !geometry) throw new KitUnsupportedError(`print area ${areaKey} is not on the template`);
  const master = ctx.masters[areaKey];
  const msize = ctx.masterSizes[areaKey];
  artWidth = Math.min(artWidth, msize.width);
  const art = await sharp(master)
    .resize(artWidth, Math.max(1, Math.round((artWidth * area.heightIn) / area.widthIn)), { fit: "fill", kernel: "lanczos3" })
    .webp({ quality: 92, alphaQuality: 100 })
    .toBuffer();
  return {
    manifest: {
      version: KIT_VERSION,
      key: kitKey(ctx),
      size,
      area: { id: area.id, widthIn: area.widthIn, heightIn: area.heightIn, wraps: geometry.wraps === true },
      artWidth,
      sides: ctx.sides.map((s, i) => ({ key: s.sideKey, personalized: s.personalized, highlights: sides[i].hl !== null })),
      lut: ctx.view.curvesLut ?? null,
    },
    sides,
    art,
  };
}

async function getKit(shop: string, productId: string) {
  const ctx = await getContext(shop, productId);
  if (!ctx) throw new LiveMockupError(404, "A realistic preview isn't available for this product.", { error: "unavailable" });
  try {
    const kit = await remember(kits, kitKey(ctx), () => withSlot(() => buildKit(ctx)));
    return { ctx, kit };
  } catch (err) {
    if (err instanceof KitUnsupportedError) throw new LiveMockupError(404, "The browser preview isn't available for this product.", { error: "kit_unsupported" });
    throw err;
  }
}

/** The kit manifest: what the storefront needs before fetching the image parts. */
export async function liveMockupKit(shop: string, productId: string): Promise<KitManifest> {
  return (await getKit(shop, productId)).kit.manifest;
}

export type KitPart = "map" | "hl" | "base" | "art";

/** One binary part of the kit. Parts are immutable for a given manifest key. */
export async function liveMockupKitPart(req: { shop: string; productId: string; part: KitPart; side: number; variantId: string | null }) {
  const { ctx, kit } = await getKit(req.shop, req.productId);
  if (req.part === "art") return { bytes: kit.art, mimeType: "image/webp", key: kit.manifest.key };
  const side = kit.sides[req.side];
  const s = ctx.sides[req.side];
  if (!side || !s) throw new LiveMockupError(404, "No such preview image.", { error: "unavailable" });
  if (req.part === "map") return { bytes: side.mapBytes, mimeType: "application/octet-stream", key: kit.manifest.key };
  if (req.part === "hl") {
    if (!side.hl) throw new LiveMockupError(404, "No highlights.", { error: "none" });
    return { bytes: side.hl, mimeType: "image/jpeg", key: kit.manifest.key };
  }
  const colours = (req.variantId && ctx.coloursByVariant.get(req.variantId)) || ctx.defaultColours;
  const key = sha256(canonicalJson({ kit: kit.manifest.key, side: s.sideKey, colours }));
  const viewSide = ctx.view.sides.find((x) => x.key === s.sideKey)!;
  const bytes = await remember(kitBases, key, () =>
    withSlot(async () => {
      const base = await buildKitBase(ctx.loaded, viewSide, colours, kit.manifest.size);
      return sharp(Buffer.from(base.data.buffer, base.data.byteOffset, base.data.byteLength), { raw: { width: base.width, height: base.height, channels: 3 } })
        .jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: "4:4:4" })
        .toBuffer();
    }),
  );
  return { bytes, mimeType: "image/jpeg", key: key.slice(0, 32) };
}

/**
 * Builds the browser preview kits (and their base photos for each variant
 * colour of the first side) of the most recently changed live products, so
 * the first shopper after a deploy or restart doesn't wait for the build.
 * Products without a kit are skipped. Returns how many kits are ready.
 */
export async function prewarmLiveKits(limit = 12): Promise<number> {
  const templates = await db.customizerTemplate.findMany({
    where: { enabled: true, artworkVersionId: { not: null } },
    select: { shop: true, productId: true },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  let ready = 0;
  for (const t of templates) {
    try {
      const { ctx } = await getKit(t.shop, t.productId);
      for (const variantId of [null, ...[...ctx.coloursByVariant.keys()].slice(0, 8)]) {
        await liveMockupKitPart({ shop: t.shop, productId: t.productId, part: "base", side: 0, variantId });
      }
      ready++;
    } catch {
      // No Studio mockup, or the view can't be drawn in the browser: nothing to warm.
    }
  }
  return ready;
}
