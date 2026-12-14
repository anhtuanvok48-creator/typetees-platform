// Realistic Mockup Preview for the storefront: the customer's personalization
// drawn on the product photo by the Studio mockup engine, on request.
//
// Presentation only. Nothing is stored (no GeneratedMockup row, no file), the
// approved master is only read, and the personalization goes through the same
// validation as a customer save (sampleLayers / buildZoneDesign). Results are
// kept in a small in-memory cache, and renders run at most two at a time so a
// burst of previews can't starve the app.

import { createHash } from "node:crypto";
import sharp from "sharp";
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
