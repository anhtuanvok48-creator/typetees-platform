// Turns a design into SVG. Used for the storefront live preview, mockup images
// and print files, so all three match. Pure string building: safe on server and
// in the browser.

import type { ImageLayer, Layer, PrintArea, TextLayer } from "./schema";

export interface ResolvedImage {
  href: string;
  width: number;
  height: number;
}

export interface RenderOptions {
  /** Output width in px of the print area. Height follows the area's aspect ratio. */
  width: number;
  /** Returns the image to draw for an upload, or null to skip it. */
  resolveImage: (uploadId: string) => ResolvedImage | null;
  /** Draw a dashed outline of the print area (preview only). */
  guides?: boolean;
  /** Prefix for element ids so several SVGs can share a page. */
  idPrefix?: string;
  /** Locked artwork drawn under the layers, stretched to the whole print area. */
  artwork?: ResolvedImage | null;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

export function areaHeightFor(area: PrintArea, width: number) {
  return (width * area.heightIn) / area.widthIn;
}

/** px per typographic point at a given output width. */
export function pxPerPt(area: PrintArea, width: number) {
  return width / (area.widthIn * 72);
}

const LINE_HEIGHT = 1.15;

function textElement(layer: TextLayer, area: PrintArea, W: number, H: number) {
  const size = layer.sizePt * pxPerPt(area, W);
  const lines = layer.text.split("\n");
  const cx = layer.x * W;
  const cy = layer.y * H;
  const anchor = layer.align === "left" ? "start" : layer.align === "right" ? "end" : "middle";
  // Vertically center the block of lines on cy (0.35em ≈ half cap height).
  const firstBaseline = cy - ((lines.length - 1) * LINE_HEIGHT * size) / 2 + 0.35 * size;
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${fmt(cx)}" y="${fmt(firstBaseline + i * LINE_HEIGHT * size)}">${escapeXml(line) || " "}</tspan>`,
    )
    .join("");
  const transform = layer.rotation ? ` transform="rotate(${fmt(layer.rotation)} ${fmt(cx)} ${fmt(cy)})"` : "";
  return (
    `<text data-layer="${escapeXml(layer.id)}" font-family="${escapeXml(layer.font)}" font-size="${fmt(size)}" ` +
    `fill="${escapeXml(layer.color)}" text-anchor="${anchor}" xml:space="preserve"${transform}>${tspans}</text>`
  );
}

function imageElement(layer: ImageLayer, W: number, H: number, image: ResolvedImage) {
  const w = layer.width * W;
  const h = w * (image.height / image.width);
  const cx = layer.x * W;
  const cy = layer.y * H;
  const transform = layer.rotation ? ` transform="rotate(${fmt(layer.rotation)} ${fmt(cx)} ${fmt(cy)})"` : "";
  return (
    `<image data-layer="${escapeXml(layer.id)}" href="${escapeXml(image.href)}" x="${fmt(cx - w / 2)}" y="${fmt(cy - h / 2)}" ` +
    `width="${fmt(w)}" height="${fmt(h)}" preserveAspectRatio="none"${transform}/>`
  );
}

/** Layers only, in print-area coordinates, clipped to the area. No <svg> wrapper. */
export function renderLayers(area: PrintArea, layers: Layer[], opts: RenderOptions) {
  const W = opts.width;
  const H = areaHeightFor(area, W);
  const clipId = `${opts.idPrefix ?? "tt"}-clip-${area.id}`;
  const body = layers
    .map((layer) => {
      if (layer.type === "text") return textElement(layer, area, W, H);
      const image = opts.resolveImage(layer.uploadId);
      return image ? imageElement(layer, W, H, image) : "";
    })
    .join("");
  const artwork = opts.artwork
    ? `<image class="tt-artwork" href="${escapeXml(opts.artwork.href)}" width="${fmt(W)}" height="${fmt(H)}" preserveAspectRatio="none" pointer-events="none"/>`
    : "";
  const guides = opts.guides
    ? // Light + dark dashes stay visible on any garment color.
      `<g class="tt-guides" fill="none" pointer-events="none">` +
      `<rect x="1" y="1" width="${fmt(W - 2)}" height="${fmt(H - 2)}" stroke="#FFFFFF" stroke-opacity="0.85" stroke-width="2"/>` +
      `<rect x="1" y="1" width="${fmt(W - 2)}" height="${fmt(H - 2)}" stroke="#13201A" stroke-opacity="0.75" stroke-width="2" stroke-dasharray="8 6"/></g>`
    : "";
  return (
    `<defs><clipPath id="${clipId}"><rect width="${fmt(W)}" height="${fmt(H)}"/></clipPath></defs>` +
    `<g clip-path="url(#${clipId})">${artwork}${body}</g>${guides}`
  );
}

/** A transparent print file for one area. */
export function renderPrintSvg(area: PrintArea, layers: Layer[], opts: RenderOptions) {
  const W = opts.width;
  const H = areaHeightFor(area, W);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${fmt(W)}" height="${fmt(H)}" viewBox="0 0 ${fmt(W)} ${fmt(H)}">` +
    renderLayers(area, layers, opts) +
    `</svg>`
  );
}

/** The design placed on the product photo, for previews and order mockups. */
export function renderMockupSvg(
  area: PrintArea,
  layers: Layer[],
  mockup: ResolvedImage | null,
  opts: Omit<RenderOptions, "width"> & { width: number },
) {
  const MW = opts.width;
  const MH = mockup ? MW * (mockup.height / mockup.width) : MW * 1.2;
  const boxW = area.box.width * MW;
  const inner = renderLayers(area, layers, { ...opts, width: boxW });
  const scale = 1; // layers are drawn at box size
  const photo = mockup
    ? `<image href="${escapeXml(mockup.href)}" width="${fmt(MW)}" height="${fmt(MH)}" preserveAspectRatio="xMidYMid meet"/>`
    : `<rect width="${fmt(MW)}" height="${fmt(MH)}" fill="#F3F6F4"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${fmt(MW)}" height="${fmt(MH)}" viewBox="0 0 ${fmt(MW)} ${fmt(MH)}">` +
    photo +
    `<g transform="translate(${fmt(area.box.x * MW)} ${fmt(area.box.y * MH)}) scale(${scale})">${inner}</g>` +
    `</svg>`
  );
}
