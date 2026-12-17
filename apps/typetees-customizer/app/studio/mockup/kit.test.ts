// Parity of the browser compositor (kit.ts) with the server mockup renderer
// (render.server.ts): the same curved (cylinder) warp, shading, highlights,
// colour fills, curve and mirrored side, compared pixel by pixel.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { UV_SCALE } from "./raster";
import { compositeMockup, loadView } from "./render.server";
import { compositeKit, decodeKitMap, encodeKitMap, prepareStatic, KIT_UV_EMPTY, type KitSide, type Rgba } from "./kit";
import { buildKitBase, buildKitHighlights, buildKitMap, kitArtWidth, kitSize } from "./kit.server";
import { sampleView } from "./test-fixtures";
import { parseMockupView } from "./view";

const W = 320, H = 240;
const BOX = { x: 70, y: 40, width: 180, height: 160 };

async function png(width: number, height: number, channels: 1 | 3 | 4, fill: (x: number, y: number) => number[]) {
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fill(x, y), (y * width + x) * channels);
  return sharp(data, { raw: { width, height, channels } }).png().toBuffer();
}

/** A mug-like cylinder: u follows asin across the body, v is linear; edges fade through the mask. */
async function assets() {
  const uv = Buffer.alloc(BOX.width * BOX.height * 4);
  const r = BOX.width / 2;
  for (let y = 0; y < BOX.height; y++)
    for (let x = 0; x < BOX.width; x++) {
      const t = (x + 0.5 - r) / r; // -1..1
      const u = 0.5 + Math.asin(Math.max(-1, Math.min(1, t))) / Math.PI;
      const v = (y + 0.5) / BOX.height + 0.04 * (1 - t * t); // slight curve
      const o = (y * BOX.width + x) * 4;
      const inside = Math.abs(t) < 0.98 && v < 1;
      uv.writeUInt16LE(inside ? Math.round(u * UV_SCALE) : 65535, o);
      uv.writeUInt16LE(inside ? Math.round(Math.min(1, v) * UV_SCALE) : 65535, o + 2);
    }
  return {
    "background.png": await png(W, H, 3, (x, y) => [200 + ((x * 3) % 40), 205 - (y % 30), 210]),
    "highlights.png": await png(W, H, 4, (x) => (x > 150 && x < 170 ? [255, 255, 255, 120] : [0, 0, 0, 0])),
    "fill-handle.png": await png(W, H, 1, (x, y) => [x >= 250 && x < 280 && y > 80 && y < 160 ? 255 : 0]),
    "design-mask.png": await png(W, H, 1, (x) => [x < 80 || x > 240 ? 128 : 255]),
    "shading.png": await png(W, H, 4, (x) => [180 + Math.round(70 * Math.sin((x / W) * Math.PI)), 190, 200, 200]),
    "uv.bin": uv,
  } as Record<string, Buffer>;
}

function viewConfig() {
  return parseMockupView(
    sampleView({
      canvas: { width: W, height: H },
      surfaces: [
        {
          key: "wrap",
          printAreaKey: "wrap",
          windowMm: { x: 0, y: 0, w: 60, h: 50 },
          fit: "width",
          artboard: { width: 240, height: 200 },
          uv: { asset: "uv.bin", box: BOX },
          mask: "design-mask.png",
          shading: { asset: "shading.png", clipToArtwork: true },
        },
      ],
      subjectBox: [60, 20, 290, 220],
      sides: [
        { key: "left-panel", mirror: false },
        { key: "right-panel", mirror: true, windowMm: { wrap: { x: 50 } } },
      ],
      curvesLut: Array.from({ length: 256 }, (_, i) => Math.min(255, Math.round(i * 1.05))),
    }),
  );
}

/** 120 x 50 mm wrap: a gradient with sharp stripes and a transparent band, like artwork + text. */
async function master() {
  return png(480, 200, 4, (x, y) => {
    if (y > 150 && y < 170) return [0, 0, 0, 0];
    const stripe = Math.floor(x / 24) % 2 === 0;
    return stripe ? [230, 40 + (y % 100), 30, 255] : [20, 60, 200 - (x % 80), 255];
  });
}

async function raw(buf: Buffer, size?: number): Promise<Rgba> {
  let p = sharp(buf).ensureAlpha();
  if (size) p = p.resize(size, size, { kernel: "lanczos3" });
  const { data, info } = await p.raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

const rgba = (r: { width: number; height: number; channels: number; data: Uint8Array }): Rgba => {
  const out = new Uint8Array(r.width * r.height * 4);
  for (let i = 0, j = 0; i < r.width * r.height; i++, j += r.channels) {
    out[i * 4] = r.data[j];
    out[i * 4 + 1] = r.data[j + 1];
    out[i * 4 + 2] = r.data[j + 2];
    out[i * 4 + 3] = 255;
  }
  return { width: r.width, height: r.height, data: out };
};

async function compare(sideKey: string, maxSize: number, colours: Record<string, string>) {
  const view = viewConfig();
  const a = await assets();
  const loaded = await loadView(view, async (k) => a[k]);
  const m = await master();
  const printAreas = { wrap: { widthMm: 120, heightMm: 50, wraps: true } };
  const side = view.sides.find((s) => s.key === sideKey)!;
  const size = kitSize(loaded, side, maxSize);

  // Server: full-size composite (exact pixels, before encoding), resized to the preview size.
  const server = await compositeMockup({ loaded, printAreas, masters: { wrap: m }, sideKey, colours });
  const r = server.raster;
  const expected = await raw(await sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: 3 } }).png().toBuffer(), size === r.width ? undefined : size);

  // Client: kit (built once) + flat area composited locally.
  const { map } = buildKitMap(loaded, side, printAreas, { wrap: { width: 480, height: 200 } }, size);
  const kit: KitSide = {
    map: decodeKitMap(encodeKitMap(map)),
    base: rgba(await buildKitBase(loaded, side, colours, size)),
    hl: rgba((await buildKitHighlights(loaded, side, size))!),
    lut: view.curvesLut ?? null,
  };
  const out = prepareStatic(kit);
  // The browser draws the flat area at the kit's art width (prefiltered).
  const artWidth = Math.min(480, kitArtWidth(map, 16));
  const art = await sharp(m).resize(artWidth, Math.round((artWidth * 200) / 480), { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  compositeKit(kit, await raw(art), true, out);

  let sum = 0, worst = 0, count = 0;
  const diffs: number[] = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) {
        const d = Math.abs(out[p + k] - expected.data[p + k]);
        sum += d;
        diffs.push(d);
        worst = Math.max(worst, d);
        count++;
      }
    }
  diffs.sort((x, y) => x - y);
  const res = { mean: sum / count, p99: diffs[Math.floor(count * 0.99)], worst };
  return { ...res, map };
}

describe("mockup kit", () => {
  it("round-trips the binary map", async () => {
    const view = viewConfig();
    const a = await assets();
    const loaded = await loadView(view, async (k) => a[k]);
    const { map } = buildKitMap(loaded, view.sides[0], { wrap: { widthMm: 120, heightMm: 50, wraps: true } }, { wrap: { width: 480, height: 200 } }, 100);
    const back = decodeKitMap(encodeKitMap(map));
    expect(back.box).toEqual(map.box);
    expect(Array.from(back.u)).toEqual(Array.from(map.u));
    expect(Array.from(back.v)).toEqual(Array.from(map.v));
    expect(Array.from(back.cov)).toEqual(Array.from(map.cov));
    expect(map.u.some((u) => u !== KIT_UV_EMPTY)).toBe(true);
    expect(() => decodeKitMap(new Uint8Array(8))).toThrow();
  });

  it("matches the server renderer at native size (front side, colour fill)", async () => {
    const r = await compare("left-panel", 1000, { handle: "#1b1c1f" });
    // Same pixels up to rounding (measured: mean 0.03, worst 2 of 255).
    expect(r.mean).toBeLessThan(0.25);
    expect(r.worst).toBeLessThanOrEqual(3);
  });

  it("matches the server renderer on the mirrored side (window crossing the seam)", async () => {
    const r = await compare("right-panel", 1000, {});
    // Same pixels up to rounding (measured: mean 0.03, worst 2 of 255).
    expect(r.mean).toBeLessThan(0.25);
    expect(r.worst).toBeLessThanOrEqual(3);
  });

  it("stays close when the kit is downsampled to preview size", async () => {
    const r = await compare("left-panel", 80, { handle: "#1f2b4a" });
    // Averaging differs only at sharp edges (measured: mean 2.6, p99 21 of 255).
    expect(r.mean).toBeLessThan(4);
    expect(r.p99).toBeLessThanOrEqual(30);
  });
});
