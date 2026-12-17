// Canvas renderer for a print area: the browser counterpart of renderLayers
// (render.ts). Both take their placement from geometry.ts, so the realistic
// preview drawn here and the print file drawn by resvg from the SVG agree on
// position, size, rotation and crop. Fonts are the same TTF files (served by
// the app proxy to the browser, bundled for resvg on the server).
//
// Pure apart from the context it is given; no imports of DOM globals.

import { areaHeightFor, imageGeometry, textGeometry } from "./geometry";
import type { Layer, PrintArea } from "./schema";

/** The subset of CanvasRenderingContext2D this renderer uses. */
export interface Ctx2D {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(rad: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  drawImage(image: unknown, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  font: string;
  fillStyle: unknown;
  textAlign: string;
  textBaseline: string;
}

export interface CanvasImage {
  /** Anything drawImage accepts (ImageBitmap, HTMLImageElement, canvas). */
  source: unknown;
  width: number;
  height: number;
}

export interface CanvasRenderOptions {
  /** Pixel width the context covers; height follows the area's aspect ratio. */
  width: number;
  resolveImage: (uploadId: string) => CanvasImage | null;
  /** Locked artwork drawn under the layers, stretched to the whole area. */
  artwork?: CanvasImage | null;
}

const RAD = Math.PI / 180;
const ALIGN = { start: "left", middle: "center", end: "right" } as const;

export function drawArea(ctx: Ctx2D, area: PrintArea, layers: Layer[], opts: CanvasRenderOptions) {
  const W = opts.width;
  const H = areaHeightFor(area, W);
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  if (opts.artwork) {
    const a = opts.artwork;
    ctx.drawImage(a.source, 0, 0, a.width, a.height, 0, 0, W, H);
  }
  for (const layer of layers) {
    if (layer.type === "text") {
      const g = textGeometry(layer, area, W);
      ctx.save();
      if (g.rotation) {
        ctx.translate(g.cx, g.cy);
        ctx.rotate(g.rotation * RAD);
        ctx.translate(-g.cx, -g.cy);
      }
      ctx.font = `${g.size}px "${layer.font}"`;
      ctx.fillStyle = layer.color;
      ctx.textAlign = ALIGN[g.anchor];
      ctx.textBaseline = "alphabetic";
      for (const line of g.lines) if (line.text) ctx.fillText(line.text, g.cx, line.y);
      ctx.restore();
    } else {
      const image = opts.resolveImage(layer.uploadId);
      if (!image) continue;
      const g = imageGeometry(layer, image, W, H);
      ctx.save();
      ctx.translate(g.cx, g.cy);
      if (g.rotation) ctx.rotate(g.rotation * RAD);
      ctx.drawImage(image.source, g.source.x, g.source.y, g.source.width, g.source.height, -g.width / 2, -g.height / 2, g.width, g.height);
      ctx.restore();
    }
  }
  ctx.restore();
}
