// Production print files honour the image crop the shopper set in the
// browser: the real renderer (SVG -> resvg -> PNG) shows only the cropped
// part of the original upload, at the placed size and position.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { renderAreaPng } from "../print.server";
import { defaultTemplateConfig, type Layer } from "../../customizer/schema";

async function quadrants() {
  // 200 x 200: red | green on top, blue | yellow below.
  const w = 200, data = Buffer.alloc(w * w * 4);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const c = y < 100 ? (x < 100 ? [255, 0, 0] : [0, 255, 0]) : x < 100 ? [0, 0, 255] : [255, 255, 0];
      data.set([...c, 255], (y * w + x) * 4);
    }
  return sharp(data, { raw: { width: w, height: w, channels: 4 } }).png().toBuffer();
}

describe("print renderer with image crop", () => {
  it("prints only the cropped quadrant, filling the placed box, original untouched", async () => {
    const area = { ...defaultTemplateConfig().areas[0], widthIn: 2, heightIn: 2 };
    const bytes = await quadrants();
    const before = Buffer.from(bytes);
    const uploads = new Map([["cupload0000000000001", { bytes, mimeType: "image/png", width: 200, height: 200 }]]);
    const layer: Layer = { id: "i", type: "image", uploadId: "cupload0000000000001", x: 0.5, y: 0.5, width: 0.5, rotation: 0, crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } };
    const { png, width, height } = await renderAreaPng(area, [layer], 100, uploads);
    expect([width, height]).toEqual([200, 200]);
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => Array.from(data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 4));
    // Box 100 x 100 centred: all yellow (the bottom-right quadrant), transparent outside.
    for (const [x, y] of [[55, 55], [100, 100], [144, 144], [55, 144]]) expect(at(x, y)).toEqual([255, 255, 0, 255]);
    expect(at(20, 20)[3]).toBe(0);
    expect(at(180, 100)[3]).toBe(0);
    expect(bytes.equals(before)).toBe(true);
  });
});
