import { describe, expect, it } from "vitest";
import {
  UV_EMPTY,
  UV_SCALE,
  applyLut,
  createRaster,
  cropRaster,
  cropUv,
  cutWindow,
  drawSurface,
  flop,
  flopInPlace,
  intersect,
  multiplyFill,
  screenLayer,
  significantBounds,
  toPatch,
  type Patch,
  type Raster,
} from "./raster";

function solid(width: number, height: number, channels: Raster["channels"], value: number[]): Raster {
  const r = createRaster(width, height, channels);
  for (let i = 0; i < width * height; i++) r.data.set(value, i * channels);
  return r;
}

const at0 = (raster: Raster): Patch => ({ x: 0, y: 0, raster });
const uvAt = (uv: Uint16Array, box: { x: number; y: number; width: number; height: number }) => ({ uv, box });

const px = (r: Raster, x: number, y: number) => Array.from(r.data.slice((y * r.width + x) * r.channels, (y * r.width + x + 1) * r.channels));

/** UV map that copies the artboard 1:1 onto the box. */
function identityUv(w: number, h: number) {
  const uv = new Uint16Array(w * h * 2);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      uv[(y * w + x) * 2] = Math.round(((x + 0.5) / w) * UV_SCALE);
      uv[(y * w + x) * 2 + 1] = Math.round(((y + 0.5) / h) * UV_SCALE);
    }
  return uv;
}

describe("multiplyFill", () => {
  it("tints only where the mask is set", () => {
    const canvas = solid(2, 1, 3, [200, 200, 200]);
    const mask = createRaster(2, 1, 1);
    mask.data[1] = 255;
    multiplyFill(at0(canvas), at0(mask), [0, 0, 255]);
    expect(px(canvas, 0, 0)).toEqual([200, 200, 200]);
    expect(px(canvas, 1, 0)).toEqual([0, 0, 200]);
  });
});

describe("drawSurface", () => {
  it("copies the artboard through an identity UV map", () => {
    const canvas = solid(8, 8, 3, [10, 10, 10]);
    const art = createRaster(4, 4, 4);
    for (let i = 0; i < 16; i++) art.data.set([i * 10, 0, 0, 255], i * 4);
    drawSurface(at0(canvas), { artboard: art, uv: uvAt(identityUv(4, 4), { x: 2, y: 2, width: 4, height: 4 }) });
    expect(px(canvas, 0, 0)).toEqual([10, 10, 10]);
    expect(px(canvas, 2, 2)).toEqual([0, 0, 0]);
    expect(px(canvas, 5, 5)).toEqual([150, 0, 0]);
  });

  it("skips empty UV cells and respects the mask and artwork alpha", () => {
    const canvas = solid(2, 1, 3, [100, 100, 100]);
    const art = solid(1, 1, 4, [255, 0, 0, 255]);
    const uv = new Uint16Array([UV_SCALE / 2, UV_SCALE / 2, UV_EMPTY, UV_EMPTY]);
    const mask = createRaster(2, 1, 1);
    mask.data.fill(128);
    drawSurface(at0(canvas), { artboard: art, uv: uvAt(uv, { x: 0, y: 0, width: 2, height: 1 }), mask: at0(mask) });
    expect(px(canvas, 0, 0)).toEqual([178, 50, 50]);
    expect(px(canvas, 1, 0)).toEqual([100, 100, 100]);
  });

  it("multiplies shading over the artwork only", () => {
    const canvas = solid(1, 1, 3, [255, 255, 255]);
    const art = solid(1, 1, 4, [200, 200, 200, 255]);
    const shading = solid(1, 1, 4, [128, 128, 128, 255]);
    drawSurface(at0(canvas), { artboard: art, uv: uvAt(new Uint16Array([UV_SCALE / 2, UV_SCALE / 2]), { x: 0, y: 0, width: 1, height: 1 }), shading: at0(shading) });
    expect(px(canvas, 0, 0)).toEqual([100, 100, 100]);
  });

  it("rejects a UV map that does not match its box", () => {
    expect(() =>
      drawSurface(at0(createRaster(2, 2, 3)), { artboard: createRaster(1, 1, 4), uv: uvAt(new Uint16Array(2), { x: 0, y: 0, width: 2, height: 2 }) }),
    ).toThrow(/UV map/);
  });
});

describe("blend helpers", () => {
  it("screens highlights", () => {
    const canvas = solid(1, 1, 3, [100, 100, 100]);
    screenLayer(at0(canvas), at0(solid(1, 1, 4, [255, 0, 128, 255])));
    expect(px(canvas, 0, 0)).toEqual([255, 100, 178]);
  });

  it("applies a LUT", () => {
    const canvas = solid(1, 1, 3, [0, 128, 255]);
    applyLut(canvas, Array.from({ length: 256 }, (_, i) => 255 - i));
    expect(px(canvas, 0, 0)).toEqual([255, 127, 0]);
  });

  it("flops horizontally", () => {
    const r = createRaster(3, 1, 1);
    r.data.set([1, 2, 3]);
    expect(Array.from(flop(r).data)).toEqual([3, 2, 1]);
  });
});

describe("cutWindow", () => {
  const strip = () => {
    const r = createRaster(4, 1, 4);
    for (let x = 0; x < 4; x++) r.data.set([x, 0, 0, 255], x * 4);
    return r;
  };

  it("wraps across the seam when asked", () => {
    const w = cutWindow(strip(), 3, 0, 3, 1, true);
    expect([0, 1, 2].map((x) => w.data[x * 4])).toEqual([3, 0, 1]);
  });

  it("leaves pixels outside the image transparent without wrap", () => {
    const w = cutWindow(strip(), 3, 0, 3, 1, false);
    expect([0, 1, 2].map((x) => w.data[x * 4 + 3])).toEqual([255, 0, 0]);
  });
});

describe("cropping (memory)", () => {
  it("finds the significant bounds of masks and layers by blend role", () => {
    const mask = createRaster(6, 4, 1);
    mask.data[1 * 6 + 2] = 9;
    mask.data[2 * 6 + 4] = 1;
    expect(significantBounds(mask)).toEqual({ x: 2, y: 1, width: 3, height: 2 });
    expect(significantBounds(createRaster(3, 3, 1))).toBeNull();

    // Black pixels change nothing in Screen, white pixels nothing in Multiply.
    const layer = solid(3, 1, 4, [0, 0, 0, 255]);
    layer.data.set([255, 255, 255, 255], 8);
    expect(significantBounds(layer, "alpha")).toEqual({ x: 0, y: 0, width: 3, height: 1 });
    expect(significantBounds(layer, "screen")).toEqual({ x: 2, y: 0, width: 1, height: 1 });
    expect(significantBounds(layer, "multiply")).toEqual({ x: 0, y: 0, width: 2, height: 1 });
    expect(significantBounds(solid(2, 2, 3, [1, 2, 3]))).toEqual({ x: 0, y: 0, width: 2, height: 2 });
  });

  it("crops rasters, intersects rects and keeps only what matters in a region", () => {
    const r = createRaster(4, 3, 1);
    for (let i = 0; i < 12; i++) r.data[i] = i + 1;
    expect(Array.from(cropRaster(r, { x: 1, y: 1, width: 2, height: 2 }).data)).toEqual([6, 7, 10, 11]);
    expect(() => cropRaster(r, { x: 3, y: 0, width: 2, height: 1 })).toThrow(/outside/);
    expect(intersect({ x: 0, y: 0, width: 4, height: 4 }, { x: 2, y: 3, width: 9, height: 9 })).toEqual({ x: 2, y: 3, width: 2, height: 1 });
    expect(intersect({ x: 0, y: 0, width: 2, height: 2 }, { x: 2, y: 0, width: 2, height: 2 })).toBeNull();

    const mask = createRaster(8, 8, 1);
    mask.data[2 * 8 + 1] = 255;
    mask.data[6 * 8 + 6] = 255;
    const p = toPatch(mask, { x: 0, y: 0, width: 4, height: 4 }, "gray")!;
    expect([p.x, p.y, p.raster.width, p.raster.height]).toEqual([1, 2, 1, 1]);
    expect(toPatch(mask, { x: 2, y: 2, width: 3, height: 3 }, "gray")).toBeNull();
  });

  it("crops a UV map to its non-empty cells inside the region", () => {
    const box = { x: 10, y: 20, width: 4, height: 3 };
    const uv = new Uint16Array(4 * 3 * 2).fill(UV_EMPTY);
    const set = (x: number, y: number, u: number) => { uv[(y * 4 + x) * 2] = u; uv[(y * 4 + x) * 2 + 1] = u; };
    set(1, 1, 100);
    set(2, 1, 200);
    set(3, 2, 300);
    const c = cropUv(uv, box, { x: 0, y: 0, width: 13, height: 100 })!;
    expect(c.box).toEqual({ x: 11, y: 21, width: 2, height: 1 });
    expect(Array.from(c.uv)).toEqual([100, 100, 200, 200]);
    expect(cropUv(uv, box, { x: 0, y: 0, width: 5, height: 5 })).toBeNull();
    expect(() => cropUv(new Uint16Array(3), box, box)).toThrow(/UV map/);
  });

  it("draws the same pixels from cropped patches as from full layers", () => {
    const W = 12, H = 10;
    const bg = solid(W, H, 3, [90, 120, 150]);
    const art = createRaster(4, 4, 4);
    for (let i = 0; i < 16; i++) art.data.set([i * 15, 255 - i * 15, 60, 200], i * 4);
    const fullMask = createRaster(W, H, 1);
    const fullShade = createRaster(W, H, 4);
    const fullHl = createRaster(W, H, 4);
    for (let y = 3; y < 8; y++) for (let x = 2; x < 9; x++) {
      fullMask.data[y * W + x] = 40 + x * 20;
      fullShade.data.set([200, 180, 160, 255], (y * W + x) * 4);
      fullHl.data.set([x * 10, 0, 30, 128], (y * W + x) * 4);
    }
    const box = { x: 1, y: 2, width: 9, height: 7 };
    const uv = new Uint16Array(9 * 7 * 2).fill(UV_EMPTY);
    for (let y = 1; y < 6; y++) for (let x = 1; x < 8; x++) {
      uv[(y * 9 + x) * 2] = Math.round((x / 9) * UV_SCALE);
      uv[(y * 9 + x) * 2 + 1] = Math.round((y / 7) * UV_SCALE);
    }

    const full = createRaster(W, H, 3);
    full.data.set(bg.data);
    multiplyFill(at0(full), at0(fullMask), [20, 40, 80]);
    drawSurface(at0(full), { artboard: art, uv: uvAt(uv, box), mask: at0(fullMask), shading: at0(fullShade) });
    screenLayer(at0(full), at0(fullHl));

    const region = { x: 3, y: 1, width: 8, height: 8 };
    const canvas: Patch = { x: region.x, y: region.y, raster: cropRaster(bg, region) };
    const cuv = cropUv(uv, box, region)!;
    multiplyFill(canvas, toPatch(fullMask, region, "gray")!, [20, 40, 80]);
    drawSurface(canvas, { artboard: art, uv: cuv, mask: toPatch(fullMask, cuv.box, "gray")!, shading: toPatch(fullShade, cuv.box, "multiply")! });
    screenLayer(canvas, toPatch(fullHl, region, "screen")!);

    expect(Array.from(canvas.raster.data)).toEqual(Array.from(cropRaster(full, region).data));
  });

  it("flops in place like flop", () => {
    const r = createRaster(5, 2, 3);
    for (let i = 0; i < r.data.length; i++) r.data[i] = i;
    const copy = flop(r);
    flopInPlace(r);
    expect(Array.from(r.data)).toEqual(Array.from(copy.data));
  });
});
