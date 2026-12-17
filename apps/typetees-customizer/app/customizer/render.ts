// Turns a design into SVG. Used for the storefront live preview, mockup images
// and print files, so all three match. Pure string building: safe on server and
// in the browser.

import type { ImageLayer, Layer, PrintArea, TextLayer } from "./schema";
import { areaHeightFor, effectiveCrop, imageGeometry, isFullCrop, textGeometry } from "./geometry";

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

export { areaHeightFor, pxPerPt } from "./geometry";

function textElement(layer: TextLayer, area: PrintArea, W: number) {
  const g = textGeometry(layer, area, W);
  const tspans = g.lines
    .map((line) => `<tspan x="${fmt(g.cx)}" y="${fmt(line.y)}">${escapeXml(line.text) || " "}</tspan>`)
    .join("");
  const transform = g.rotation ? ` transform="rotate(${fmt(g.rotation)} ${fmt(g.cx)} ${fmt(g.cy)})"` : "";
  return (
    `<text data-layer="${escapeXml(layer.id)}" font-family="${escapeXml(layer.font)}" font-size="${fmt(g.size)}" ` +
    `fill="${escapeXml(layer.color)}" text-anchor="${g.anchor}" xml:space="preserve"${transform}>${tspans}</text>`
  );
}

function imageElement(layer: ImageLayer, W: number, H: number, image: ResolvedImage) {
  const g = imageGeometry(layer, image, W, H);
  const transform = g.rotation ? ` transform="rotate(${fmt(g.rotation)} ${fmt(g.cx)} ${fmt(g.cy)})"` : "";
  const crop = effectiveCrop(layer.crop);
  if (isFullCrop(crop)) {
    // Unchanged markup for uncropped images, so existing print files stay identical.
    return (
      `<image data-layer="${escapeXml(layer.id)}" href="${escapeXml(image.href)}" x="${fmt(g.x)}" y="${fmt(g.y)}" ` +
      `width="${fmt(g.width)}" height="${fmt(g.height)}" preserveAspectRatio="none"${transform}/>`
    );
  }
  // Cropped: a nested viewport shows only the source rectangle.
  const s = g.source;
  return (
    `<g data-layer="${escapeXml(layer.id)}"${transform}>` +
    `<svg x="${fmt(g.x)}" y="${fmt(g.y)}" width="${fmt(g.width)}" height="${fmt(g.height)}" ` +
    `viewBox="${fmt(s.x)} ${fmt(s.y)} ${fmt(s.width)} ${fmt(s.height)}" preserveAspectRatio="none" overflow="hidden">` +
    `<image href="${escapeXml(image.href)}" width="${fmt(image.width)}" height="${fmt(image.height)}" preserveAspectRatio="none"/>` +
    `</svg></g>`
  );
}

/** Layers only, in print-area coordinates, clipped to the area. No <svg> wrapper. */
export function renderLayers(area: PrintArea, layers: Layer[], opts: RenderOptions) {
  const W = opts.width;
  const H = areaHeightFor(area, W);
  const clipId = `${opts.idPrefix ?? "tt"}-clip-${area.id}`;
  const body = layers
    .map((layer) => {
      if (layer.type === "text") return textElement(layer, area, W);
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
