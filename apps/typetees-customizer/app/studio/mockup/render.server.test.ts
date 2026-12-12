import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { UV_SCALE } from "./raster";
import { loadView, renderMockup, squareCrop } from "./render.server";
import { sampleView } from "./test-fixtures";
import { parseMockupView } from "./view";

const W = 64, H = 48;

async function png(width: number, height: number, channels: 1 | 3 | 4, fill: (x: number, y: number) => number[]) {
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fill(x, y), (y * width + x) * channels);
  return sharp(data, { raw: { width, height, channels } }).png().toBuffer();
}

async function fixture() {
  const box = { w: 32, h: 32 };
  const uv = Buffer.alloc(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      uv.writeUInt16LE(Math.round(((x + 0.5) / box.w) * UV_SCALE), (y * box.w + x) * 4);
      uv.writeUInt16LE(Math.round(((y + 0.5) / box.h) * UV_SCALE), (y * box.w + x) * 4 + 2);
    }
  const assets: Record<string, Buffer> = {
    "background.png": await png(W, H, 3, () => [128, 128, 128]),
    "highlights.png": await png(W, H, 4, () => [0, 0, 0, 0]),
    "fill-handle.png": await png(W, H, 1, (x) => [x < 8 ? 255 : 0]),
    "design-mask.png": await png(W, H, 1, () => [255]),
    "shading.png": await png(W, H, 4, () => [255, 255, 255, 255]),
    "uv.bin": uv,
  };
  const view = parseMockupView(sampleView());
  const loaded = await loadView(view, async (k) => assets[k]);
  // 100 x 50 mm print area: left half red, right half blue.
  const master = await png(200, 100, 4, (x) => (x < 100 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  return { view, loaded, master, printAreas: { wrap: { widthMm: 100, heightMm: 50, wraps: true } } };
}

async function rawOf(image: Buffer) {
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
  return (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
}

describe("renderMockup", () => {
  it("draws the print-area window onto the surface and exports the configured size", async () => {
    const f = await fixture();
    const r = await renderMockup({ loaded: f.loaded, printAreas: f.printAreas, masters: { wrap: f.master }, sideKey: "left-panel" });
    expect(r.width).toBe(256);
    const meta = await sharp(r.image).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 256, 256]);
    const at = await rawOf(r.image);
    // Canvas 64x48 crops to a 48 px square at x 8; output (128, 128) is canvas
    // (32, 24), inside the surface, which shows the 0-50 mm (red) window.
    const [rr, gg, bb] = at(128, 128);
    expect(rr).toBeGreaterThan(200);
    expect(gg).toBeLessThan(40);
    expect(bb).toBeLessThan(40);
  });

  it("shows the other window on the mirrored side", async () => {
    const f = await fixture();
    const r = await renderMockup({ loaded: f.loaded, printAreas: f.printAreas, masters: { wrap: f.master }, sideKey: "right-panel" });
    const [rr, , bb] = (await rawOf(r.image))(128, 128);
    expect(bb).toBeGreaterThan(200);
    expect(rr).toBeLessThan(40);
  });

  it("applies colour fills and changes the input hash with them", async () => {
    const f = await fixture();
    const base = { loaded: f.loaded, printAreas: f.printAreas, masters: { wrap: f.master }, sideKey: "left-panel" };
    const white = await renderMockup(base);
    const navy = await renderMockup({ ...base, colours: { handle: "#000080" } });
    expect(navy.inputHash).not.toBe(white.inputHash);
    expect((await renderMockup(base)).inputHash).toBe(white.inputHash);
    await expect(renderMockup({ ...base, colours: { handle: "navy" } })).rejects.toThrow(/#RRGGBB/);
  });

  it("refuses unknown sides and missing masters", async () => {
    const f = await fixture();
    await expect(renderMockup({ loaded: f.loaded, printAreas: f.printAreas, masters: { wrap: f.master }, sideKey: "nope" })).rejects.toThrow(/no side/);
    await expect(renderMockup({ loaded: f.loaded, printAreas: f.printAreas, masters: {} })).rejects.toThrow(/no master/);
  });

  it("rejects assets whose size does not match the canvas", async () => {
    const view = parseMockupView(sampleView());
    const small = await png(10, 10, 3, () => [0, 0, 0]);
    await expect(loadView(view, async () => small)).rejects.toThrow(/canvas/);
  });
});

describe("squareCrop", () => {
  it("centres on the subject and mirrors it", () => {
    const view = parseMockupView(sampleView({ subjectBox: [0, 0, 20, 48] }));
    expect(squareCrop(view, false)).toEqual({ left: 0, top: 0, width: 48, height: 48 });
    expect(squareCrop(view, true)).toEqual({ left: 16, top: 0, width: 48, height: 48 });
  });
});
