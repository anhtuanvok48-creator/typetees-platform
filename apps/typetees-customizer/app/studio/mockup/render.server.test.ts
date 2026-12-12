import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { UV_SCALE } from "./raster";
import { exportRegion, loadView, renderMockup, sourceRegion, squareCrop } from "./render.server";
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

describe("export region (memory)", () => {
  it("covers only the squares the sides can export", () => {
    const view = parseMockupView(sampleView({ subjectBox: [0, 0, 20, 48] }));
    expect(sourceRegion(view, false)).toEqual({ x: 0, y: 0, width: 48, height: 48 });
    expect(sourceRegion(view, true)).toEqual({ x: 0, y: 0, width: 48, height: 48 });
    const one = parseMockupView(sampleView({ subjectBox: [0, 0, 20, 48], sides: [{ key: "front", mirror: false }] }));
    expect(exportRegion(one)).toEqual({ x: 0, y: 0, width: 48, height: 48 });
    expect(exportRegion(parseMockupView(sampleView()))).toEqual({ x: 8, y: 0, width: 48, height: 48 });
  });

  it("loads layers cropped to the region and to their content", async () => {
    const f = await fixture();
    expect(f.loaded.region).toEqual({ x: 8, y: 0, width: 48, height: 48 });
    expect([f.loaded.background.x, f.loaded.background.raster.width, f.loaded.background.raster.height]).toEqual([8, 48, 48]);
    // Highlights are fully transparent: dropped. The handle fill (x < 8) lies outside the region: dropped.
    expect(f.loaded.highlights).toBeNull();
    expect(f.loaded.fills.get("handle")).toBeNull();
    // White shading multiplies by 1: dropped. The mask is cropped to the UV box.
    const s = f.loaded.surfaces.get("wrap")!;
    expect(s.shading).toBeNull();
    expect(s.uv!.box).toEqual({ x: 16, y: 8, width: 32, height: 32 });
    expect([s.mask!.x, s.mask!.y, s.mask!.raster.width, s.mask!.raster.height]).toEqual([16, 8, 32, 32]);
    // Assets that ended up empty are still part of the input hash.
    expect(Object.keys(f.loaded.assetShas).sort()).toEqual(["background.png", "design-mask.png", "fill-handle.png", "highlights.png", "shading.png", "uv.bin"]);
  });

  it("matches a reference render composited on the full canvas", async () => {
    // Background gradient, a fill mask over the subject and semi-transparent
    // highlights, so every cropped layer takes part in the result.
    const assets: Record<string, Buffer> = {
      "background.png": await png(W, H, 3, (x, y) => [x * 3, y * 4, 200]),
      "highlights.png": await png(W, H, 4, (x, y) => (x > 30 && y > 10 && y < 30 ? [120, 120, 120, 160] : [0, 0, 0, 0])),
      "fill-handle.png": await png(W, H, 1, (x) => [x > 44 && x < 52 ? 255 : 0]),
      "design-mask.png": await png(W, H, 1, (x) => [x < 40 ? 255 : 100]),
      "shading.png": await png(W, H, 4, (x) => [255 - x, 255 - x, 255 - x, 255]),
      "uv.bin": (await fixtureUv()),
    };
    const view = parseMockupView(sampleView());
    const loaded = await loadView(view, async (k) => assets[k]);
    const master = await png(200, 100, 4, (x, y) => [x, y * 2, 255 - x, 255]);
    const printAreas = { wrap: { widthMm: 100, heightMm: 50, wraps: true } };
    for (const sideKey of ["left-panel", "right-panel"]) {
      const r = await renderMockup({ loaded, printAreas, masters: { wrap: master }, sideKey, colours: { handle: "#1f2b4a" } });
      const ref = await referenceRender(assets, master, sideKey);
      const got = await sharp(r.image).raw().toBuffer();
      expect(got.length).toBe(ref.length);
      let maxDiff = 0;
      for (let i = 0; i < got.length; i++) maxDiff = Math.max(maxDiff, Math.abs(got[i] - ref[i]));
      expect(maxDiff).toBe(0);
    }
  });
});

async function fixtureUv() {
  const uv = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      uv.writeUInt16LE(Math.round(((x + 0.5) / 32) * UV_SCALE), (y * 32 + x) * 4);
      uv.writeUInt16LE(Math.round(((y + 0.5) / 32) * UV_SCALE), (y * 32 + x) * 4 + 2);
    }
  return uv;
}

/** The pre-optimisation pipeline: full-canvas layers, composite, flop, crop, encode. */
async function referenceRender(assets: Record<string, Buffer>, master: Buffer, sideKey: string) {
  const { createRaster, drawSurface, flop, hexToRgb, multiplyFill, screenLayer } = await import("./raster");
  const { prepareArtboard } = await import("./render.server");
  const view = parseMockupView(sampleView());
  const side = view.sides.find((s) => s.key === sideKey)!;
  const dec = async (k: string, ch: 1 | 3 | 4) => {
    let p = sharp(assets[k]);
    p = ch === 4 ? p.ensureAlpha() : ch === 3 ? p.removeAlpha() : p.removeAlpha().toColourspace("b-w");
    const data = await p.raw().toBuffer();
    return { width: W, height: H, channels: ch, data: new Uint8Array(data) } as const;
  };
  const at0 = (raster: { width: number; height: number; channels: 1 | 3 | 4; data: Uint8Array }) => ({ x: 0, y: 0, raster });
  const canvas = createRaster(W, H, 3);
  canvas.data.set((await dec("background.png", 3)).data);
  multiplyFill(at0(canvas), at0(await dec("fill-handle.png", 1)), hexToRgb("#1f2b4a"));
  const surface = view.surfaces[0];
  const meta = await sharp(master).metadata();
  const artboard = await prepareArtboard(master, { width: meta.width!, height: meta.height! }, { widthMm: 100, heightMm: 50, wraps: true }, surface, side);
  const uvBytes = assets["uv.bin"];
  const uv = new Uint16Array(uvBytes.length / 2);
  for (let i = 0; i < uv.length; i++) uv[i] = uvBytes.readUInt16LE(i * 2);
  drawSurface(at0(canvas), { artboard, uv: { uv, box: surface.uv.box }, mask: at0(await dec("design-mask.png", 1)), shading: at0(await dec("shading.png", 4)) });
  screenLayer(at0(canvas), at0(await dec("highlights.png", 4)));
  const out = side.mirror ? flop(canvas) : canvas;
  const c = squareCrop(view, side.mirror);
  return sharp(Buffer.from(out.data), { raw: { width: W, height: H, channels: 3 } })
    .extract(c)
    .resize(view.output.size, view.output.size, { kernel: "lanczos3" })
    .toColourspace("srgb")
    .jpeg({ quality: view.output.quality, mozjpeg: true })
    .toBuffer()
    .then((b) => sharp(b).raw().toBuffer());
}
