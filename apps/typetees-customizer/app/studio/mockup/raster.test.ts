import { describe, expect, it } from "vitest";
import { UV_EMPTY, UV_SCALE, applyLut, createRaster, cutWindow, drawSurface, flop, multiplyFill, screenLayer, type Raster } from "./raster";

function solid(width: number, height: number, channels: Raster["channels"], value: number[]): Raster {
  const r = createRaster(width, height, channels);
  for (let i = 0; i < width * height; i++) r.data.set(value, i * channels);
  return r;
}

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
    multiplyFill(canvas, mask, [0, 0, 255]);
    expect(px(canvas, 0, 0)).toEqual([200, 200, 200]);
    expect(px(canvas, 1, 0)).toEqual([0, 0, 200]);
  });
});

describe("drawSurface", () => {
  it("copies the artboard through an identity UV map", () => {
    const canvas = solid(8, 8, 3, [10, 10, 10]);
    const art = createRaster(4, 4, 4);
    for (let i = 0; i < 16; i++) art.data.set([i * 10, 0, 0, 255], i * 4);
    drawSurface(canvas, { artboard: art, uv: identityUv(4, 4), box: { x: 2, y: 2, width: 4, height: 4 } });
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
    drawSurface(canvas, { artboard: art, uv, box: { x: 0, y: 0, width: 2, height: 1 }, mask });
    expect(px(canvas, 0, 0)).toEqual([178, 50, 50]);
    expect(px(canvas, 1, 0)).toEqual([100, 100, 100]);
  });

  it("multiplies shading over the artwork only", () => {
    const canvas = solid(1, 1, 3, [255, 255, 255]);
    const art = solid(1, 1, 4, [200, 200, 200, 255]);
    const shading = solid(1, 1, 4, [128, 128, 128, 255]);
    drawSurface(canvas, { artboard: art, uv: new Uint16Array([UV_SCALE / 2, UV_SCALE / 2]), box: { x: 0, y: 0, width: 1, height: 1 }, shading });
    expect(px(canvas, 0, 0)).toEqual([100, 100, 100]);
  });

  it("rejects a UV map that does not match its box", () => {
    expect(() =>
      drawSurface(createRaster(2, 2, 3), { artboard: createRaster(1, 1, 4), uv: new Uint16Array(2), box: { x: 0, y: 0, width: 2, height: 2 } }),
    ).toThrow(/UV map/);
  });
});

describe("blend helpers", () => {
  it("screens highlights", () => {
    const canvas = solid(1, 1, 3, [100, 100, 100]);
    screenLayer(canvas, solid(1, 1, 4, [255, 0, 128, 255]));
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
