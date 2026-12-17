// Layer geometry: where a text or image layer lands in a print area rendered
// at a given pixel width. The single source of truth for placement, shared by
// the SVG builder (storefront design preview + production print files, via
// resvg) and the canvas renderer (storefront realistic preview), so position,
// size, rotation and crop match exactly between preview and print.
//
// Pure: no DOM or Node APIs.

import type { ImageCrop, ImageLayer, PrintArea, TextLayer } from "./schema";

export const LINE_HEIGHT = 1.15;

export function areaHeightFor(area: Pick<PrintArea, "widthIn" | "heightIn">, width: number) {
  return (width * area.heightIn) / area.widthIn;
}

/** px per typographic point at a given output width. */
export function pxPerPt(area: Pick<PrintArea, "widthIn">, width: number) {
  return width / (area.widthIn * 72);
}

export interface TextGeometry {
  /** Font size in px. */
  size: number;
  /** Rotation centre (and anchor x of every line). */
  cx: number;
  cy: number;
  rotation: number;
  anchor: "start" | "middle" | "end";
  /** One entry per line: text and baseline y. */
  lines: { text: string; y: number }[];
}

export function textGeometry(layer: TextLayer, area: Pick<PrintArea, "widthIn" | "heightIn">, W: number): TextGeometry {
  const H = areaHeightFor(area, W);
  const size = layer.sizePt * pxPerPt(area, W);
  const lines = layer.text.split("\n");
  const cx = layer.x * W;
  const cy = layer.y * H;
  // Vertically center the block of lines on cy (0.35em ≈ half cap height).
  const firstBaseline = cy - ((lines.length - 1) * LINE_HEIGHT * size) / 2 + 0.35 * size;
  return {
    size,
    cx,
    cy,
    rotation: layer.rotation,
    anchor: layer.align === "left" ? "start" : layer.align === "right" ? "end" : "middle",
    lines: lines.map((text, i) => ({ text, y: firstBaseline + i * LINE_HEIGHT * size })),
  };
}

export const FULL_CROP: ImageCrop = { x: 0, y: 0, width: 1, height: 1 };

/** The crop to apply, or the full image when none is set or it is invalid. */
export function effectiveCrop(crop: ImageCrop | undefined | null): ImageCrop {
  if (!crop) return FULL_CROP;
  const ok =
    [crop.x, crop.y, crop.width, crop.height].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    crop.x >= 0 && crop.y >= 0 && crop.width > 0 && crop.height > 0 &&
    crop.x + crop.width <= 1 + 1e-9 && crop.y + crop.height <= 1 + 1e-9;
  return ok ? crop : FULL_CROP;
}

export const isFullCrop = (c: ImageCrop) => c.x === 0 && c.y === 0 && c.width === 1 && c.height === 1;

export interface ImageGeometry {
  /** Placed box (before rotation) in area px. */
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  rotation: number;
  /** Source rectangle in image px. */
  source: { x: number; y: number; width: number; height: number };
}

/**
 * Placement of an image layer. `layer.width` is the width of the visible
 * (cropped) part as a fraction of the area width; the height follows the
 * cropped part's aspect ratio.
 */
export function imageGeometry(layer: ImageLayer, image: { width: number; height: number }, W: number, H: number): ImageGeometry {
  const crop = effectiveCrop(layer.crop);
  const sw = crop.width * image.width;
  const sh = crop.height * image.height;
  const w = layer.width * W;
  const h = w * (sh / sw);
  const cx = layer.x * W;
  const cy = layer.y * H;
  return {
    x: cx - w / 2,
    y: cy - h / 2,
    width: w,
    height: h,
    cx,
    cy,
    rotation: layer.rotation,
    source: { x: crop.x * image.width, y: crop.y * image.height, width: sw, height: sh },
  };
}

/** Print resolution of an image layer at its placed size (uses the cropped width). */
export function imageDpi(layer: Pick<ImageLayer, "width" | "crop">, imageWidthPx: number, areaWidthIn: number) {
  return (imageWidthPx * effectiveCrop(layer.crop).width) / (layer.width * areaWidthIn);
}
