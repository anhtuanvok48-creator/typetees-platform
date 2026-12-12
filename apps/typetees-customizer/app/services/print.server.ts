// Renders print-ready files for a design:
//   - print_png: transparent PNG per print area at the template DPI (pHYs set)
//   - print_pdf: one PDF, one page per area at exact physical size
//   - mockup:    the design on the product photo, for order review
// Uses the same SVG builder as the storefront preview.

import { createHash } from "node:crypto";
import { Resvg } from "@resvg/resvg-js";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import type { Layer, PrintArea, TemplateConfig } from "../customizer/schema";
import { printPixels } from "../customizer/schema";
import { renderMockupSvg, renderPrintSvg, type ResolvedImage } from "../customizer/render";
import { allFontFiles } from "./fonts.server";

/**
 * Version of the print renderer (SVG builder + resvg + PDF). Recorded in
 * template snapshots and order manifests; bump it when print output changes.
 */
export const PRINT_RENDERER_VERSION = "print-renderer/1";

export interface UploadBytes {
  bytes: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export interface RenderedFile {
  kind: "print_png" | "print_pdf" | "mockup";
  area: string | null;
  bytes: Buffer;
  mimeType: string;
  width: number;
  height: number;
  sha256: string;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function dataUri(u: UploadBytes): ResolvedImage {
  return { href: `data:${u.mimeType};base64,${u.bytes.toString("base64")}`, width: u.width, height: u.height };
}

function svgToPng(svg: string, width: number) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { fontFiles: allFontFiles(), loadSystemFonts: false, defaultFontFamily: "Inter" },
    imageRendering: 0,
    shapeRendering: 2,
    textRendering: 1,
  });
  return resvg.render().asPng();
}

export async function renderAreaPng(
  area: PrintArea,
  layers: Layer[],
  dpi: number,
  uploads: Map<string, UploadBytes>,
  artwork: UploadBytes | null = null,
) {
  const { width, height } = printPixels(area, dpi);
  const svg = renderPrintSvg(area, layers, {
    width,
    artwork: artwork ? dataUri(artwork) : null,
    resolveImage: (id) => {
      const u = uploads.get(id);
      return u ? dataUri(u) : null;
    },
  });
  const raw = svgToPng(svg, width);
  // Record the print resolution in the PNG so RIP software sizes it correctly.
  const png = await sharp(raw).withMetadata({ density: dpi }).png({ compressionLevel: 9 }).toBuffer();
  return { png, width, height };
}

export async function renderMockupPng(
  area: PrintArea,
  layers: Layer[],
  mockup: UploadBytes | null,
  uploads: Map<string, UploadBytes>,
  width = 1200,
  artwork: UploadBytes | null = null,
) {
  const svg = renderMockupSvg(area, layers, mockup ? dataUri(mockup) : null, {
    width,
    artwork: artwork ? dataUri(artwork) : null,
    resolveImage: (id) => {
      const u = uploads.get(id);
      return u ? dataUri(u) : null;
    },
  });
  const png = Buffer.from(svgToPng(svg, width));
  const meta = await sharp(png).metadata();
  return { png, width: meta.width ?? width, height: meta.height ?? 0 };
}

export async function renderDesignFiles(input: {
  template: TemplateConfig;
  areas: Record<string, Layer[]>;
  uploads: Map<string, UploadBytes>;
  /** Mockup photos per area id, already downloaded. */
  mockups?: Map<string, UploadBytes>;
  /** Locked artwork per area id, already downloaded (print resolution). */
  artworks?: Map<string, UploadBytes>;
}): Promise<RenderedFile[]> {
  const files: RenderedFile[] = [];
  const pdf = await PDFDocument.create();
  pdf.setTitle("Typetees print file");
  pdf.setProducer("Typetees Customizer");

  for (const area of input.template.areas) {
    const layers = input.areas[area.id];
    // Locked products print only the areas the customer personalized; the
    // other panels use the merchant's master artwork file as is.
    if (!layers?.length) continue;
    const artwork = input.artworks?.get(area.id) ?? null;

    const { png, width, height } = await renderAreaPng(area, layers, input.template.dpi, input.uploads, artwork);
    files.push({ kind: "print_png", area: area.id, bytes: png, mimeType: "image/png", width, height, sha256: sha(png) });

    const page = pdf.addPage([area.widthIn * 72, area.heightIn * 72]);
    const image = await pdf.embedPng(png);
    page.drawImage(image, { x: 0, y: 0, width: area.widthIn * 72, height: area.heightIn * 72 });

    const mockup = await renderMockupPng(area, layers, input.mockups?.get(area.id) ?? null, input.uploads, 1200, artwork);
    files.push({
      kind: "mockup",
      area: area.id,
      bytes: mockup.png,
      mimeType: "image/png",
      width: mockup.width,
      height: mockup.height,
      sha256: sha(mockup.png),
    });
  }

  if (pdf.getPageCount() > 0) {
    const bytes = Buffer.from(await pdf.save());
    files.push({ kind: "print_pdf", area: null, bytes, mimeType: "application/pdf", width: 0, height: 0, sha256: sha(bytes) });
  }
  return files;
}
