// Realistic Mockup Preview drawn in the browser.
//
// Downloads the product's mockup kit once (app/studio/mockup/kit.ts: photo,
// highlights, curve and the per-pixel warp map), then on every edit draws the
// flat print area (artwork + the customer's text, canvas-render.ts) and warps
// it onto the photo locally. No request per keystroke; a variant change
// fetches only that variant's base photo (cached).

import { drawArea, type CanvasImage } from "../../app/customizer/canvas-render";
import { areaHeightFor } from "../../app/customizer/geometry";
import type { Layer, PrintArea } from "../../app/customizer/schema";
import { compositeKit, decodeKitMap, prepareStatic, type KitManifest, type KitSide, type Rgba } from "../../app/studio/mockup/kit";

export function kitSupported() {
  return (
    typeof window !== "undefined" &&
    typeof (window as { DecompressionStream?: unknown }).DecompressionStream === "function" &&
    typeof createImageBitmap === "function" &&
    typeof document.createElement("canvas").getContext === "function"
  );
}

async function fetchOk(url: string) {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`kit request failed (${res.status})`);
  return res;
}

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

function ctx2d(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2D canvas");
  return ctx;
}

async function bitmapOf(blob: Blob) {
  return createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" } as ImageBitmapOptions);
}

async function pixelsOf(blob: Blob, size: number): Promise<Rgba> {
  const bmp = await bitmapOf(blob);
  const c = canvas(size, size);
  const ctx = ctx2d(c);
  ctx.drawImage(bmp, 0, 0, size, size);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: img.data };
}

async function gunzip(res: Response) {
  const stream = res.body!.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

interface SideState {
  kit: KitSide;
  /** Base photo of `variantId` currently in `kit`. */
  variantId: string;
  /** Photo + highlights + curve for the current variant (copied before each composite). */
  still: Uint8ClampedArray;
}

export class KitPreview {
  /** Loaded sides; others load on first use (only the stage's side is needed up front). */
  private sides: (SideState | undefined)[] = [];
  private loading = new Map<number, Promise<void>>();
  private bases = new Map<string, Promise<Rgba>>();
  private artCanvas: HTMLCanvasElement;
  private artCtx: CanvasRenderingContext2D;
  private out: ImageData;
  private variantId = "";

  private constructor(
    readonly manifest: KitManifest,
    private readonly url: (q: Record<string, string>) => string,
    private art: CanvasImage,
    private readonly area: PrintArea,
  ) {
    const w = manifest.artWidth;
    this.artCanvas = canvas(w, Math.max(1, Math.round(areaHeightFor(area, w))));
    this.artCtx = ctx2d(this.artCanvas);
    this.out = new ImageData(manifest.size, manifest.size);
  }

  /** Loads the kit for a product, or null when it isn't available (the caller falls back to server previews). */
  static async load(opts: { proxyBase: string; productId: string; variantId: string; areas: PrintArea[] }): Promise<KitPreview | null> {
    if (!kitSupported()) return null;
    const base = `${opts.proxyBase}/mockups`;
    const res = await fetch(`${base}?${new URLSearchParams({ productId: opts.productId, kit: "1" })}`, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const manifest = (await res.json()) as KitManifest;
    if (manifest?.version !== 1 || !manifest.sides?.length) return null;
    const area = opts.areas.find((a) => a.id === manifest.area.id);
    if (!area) return null;
    const url = (q: Record<string, string>) => `${base}?${new URLSearchParams({ productId: opts.productId, kit: "1", k: manifest.key, ...q })}`;

    // The artwork and the first side's parts download in parallel.
    const preview = new KitPreview(manifest, url, { source: canvas(1, 1), width: 1, height: 1 }, area);
    preview.variantId = opts.variantId;
    const [artBmp] = await Promise.all([fetchOk(url({ part: "art" })).then(async (r) => bitmapOf(await r.blob())), preview.ensureSide(0)]);
    preview.art = { source: artBmp, width: artBmp.width, height: artBmp.height };
    return preview;
  }

  /** Loads a side's map, highlights and base photo (once). */
  ensureSide(index: number): Promise<void> {
    if (this.sides[index] || index >= this.manifest.sides.length) return Promise.resolve();
    let p = this.loading.get(index);
    if (!p) {
      p = (async () => {
        const i = String(index);
        const [map, hl, bases] = await Promise.all([
          (async () => decodeKitMap(await gunzip(await fetchOk(this.url({ part: "map", i })))))(),
          (async () => (this.manifest.sides[index].highlights ? pixelsOf(await (await fetchOk(this.url({ part: "hl", i }))).blob(), this.manifest.size) : null))(),
          this.loadedBase(this.variantId, index),
        ]);
        const kit: KitSide = { map, base: bases, hl, lut: this.manifest.lut };
        this.sides[index] = { kit, variantId: this.variantId, still: prepareStatic(kit) };
      })();
      p.catch(() => this.loading.delete(index));
      this.loading.set(index, p);
    }
    return p;
  }

  get sideCount() {
    return this.manifest.sides.length;
  }

  /** A side's base photo for a variant (fetched once, then cached). */
  private loadedBase(variantId: string, index: number): Promise<Rgba> {
    const key = `${variantId}|${index}`;
    let p = this.bases.get(key);
    if (!p) {
      p = (async () => pixelsOf(await (await fetchOk(this.url({ part: "base", i: String(index), variantId }))).blob(), this.manifest.size))();
      p.catch(() => this.bases.delete(key));
      this.bases.set(key, p);
    }
    return p;
  }

  /** Switches the photo colours to a variant's. Resolves once the loaded sides are ready to draw. */
  async setVariant(variantId: string) {
    if (variantId === this.variantId) return;
    this.variantId = variantId;
    await Promise.all(this.sides.map((_, i) => this.refreshSide(i)));
  }

  /** Brings a loaded side's base photo up to the current variant. */
  private async refreshSide(index: number) {
    const s = this.sides[index];
    const variantId = this.variantId;
    if (!s || s.variantId === variantId) return;
    const base = await this.loadedBase(variantId, index);
    if (this.variantId !== variantId) return; // a newer change won
    s.kit = { ...s.kit, base };
    s.variantId = variantId;
    s.still = prepareStatic(s.kit);
  }

  /**
   * Draws side `index` with the given layers (print-area coordinates) into
   * `target`. Returns the time spent, for diagnostics.
   */
  render(index: number, layers: Layer[], resolveImage: (id: string) => CanvasImage | null, target: HTMLCanvasElement) {
    const t0 = performance.now();
    const side = this.sides[index];
    if (!side) {
      // Not loaded yet: load it, then draw.
      void this.ensureSide(index).then(() => this.render(index, layers, resolveImage, target), () => undefined);
      return 0;
    }
    if (side.variantId !== this.variantId) void this.refreshSide(index).then(() => this.render(index, layers, resolveImage, target), () => undefined);
    drawArea(this.artCtx as unknown as Parameters<typeof drawArea>[0], this.area, layers, { width: this.artCanvas.width, resolveImage, artwork: this.art });
    const a = this.artCtx.getImageData(0, 0, this.artCanvas.width, this.artCanvas.height);
    const out = this.out.data;
    out.set(side.still);
    compositeKit(side.kit, { width: a.width, height: a.height, data: a.data }, this.manifest.area.wraps, out);
    const size = this.manifest.size;
    if (target.width !== size) target.width = size;
    if (target.height !== size) target.height = size;
    ctx2d(target).putImageData(this.out, 0, 0);
    return performance.now() - t0;
  }
}
