import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderAreaPng, renderDesignFiles, type UploadBytes } from "../print.server";
import { defaultTemplateConfig, type Layer } from "../../customizer/schema";

const template = defaultTemplateConfig();
template.dpi = 150; // keep tests fast
const front = template.areas[0];

async function logo(): Promise<UploadBytes> {
  const bytes = await sharp({ create: { width: 400, height: 200, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
    .png()
    .toBuffer();
  return { bytes, mimeType: "image/png", width: 400, height: 200 };
}

const text: Layer = { id: "t", type: "text", text: "TYPETEES", font: "Bebas Neue", color: "#0B7A3E", sizePt: 96, align: "center", x: 0.5, y: 0.7, rotation: 0 };
const img: Layer = { id: "i", type: "image", uploadId: "u1", x: 0.5, y: 0.25, width: 0.5, rotation: 0 };

describe("print rendering", () => {
  it("renders a transparent PNG at exact print size with DPI metadata and visible ink", async () => {
    const uploads = new Map([["u1", await logo()]]);
    const { png, width, height } = await renderAreaPng(front, [text, img], 150, uploads);
    expect([width, height]).toEqual([1800, 2250]); // 12x15in @150
    const meta = await sharp(png).metadata();
    expect(meta).toMatchObject({ width: 1800, height: 2250, hasAlpha: true, density: 150 });

    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => {
      const i = (y * info.width + x) * 4;
      return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    };
    expect(at(5, 5)[3]).toBe(0); // corner transparent
    expect(at(900, Math.round(2250 * 0.25))).toEqual([255, 0, 0, 255]); // image center red
    // Some opaque green text pixels exist in the text band.
    let green = 0;
    for (let x = 300; x < 1500; x += 3) {
      const [r, g, b, a] = at(x, Math.round(2250 * 0.7));
      if (a > 200 && g > r && g > b) green++;
    }
    expect(green).toBeGreaterThan(10);
  });

  it("produces PNG per area, mockups and a PDF with one page per area at physical size", async () => {
    const uploads = new Map([["u1", await logo()]]);
    const files = await renderDesignFiles({ template, areas: { front: [text], back: [img] }, uploads });
    expect(files.map((f) => `${f.kind}:${f.area}`)).toEqual([
      "print_png:front",
      "mockup:front",
      "print_png:back",
      "mockup:back",
      "print_pdf:null",
    ]);
    const pdf = await PDFDocument.load(files.at(-1)!.bytes);
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 12 * 72, height: 15 * 72 });
    expect(pdf.getPage(1).getSize()).toEqual({ width: 12 * 72, height: 16 * 72 });
  });

  it("renders nothing for an empty design", async () => {
    expect(await renderDesignFiles({ template, areas: {}, uploads: new Map() })).toEqual([]);
  });
});
