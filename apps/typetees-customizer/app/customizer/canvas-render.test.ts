// The browser canvas renderer must place layers exactly where the SVG print
// renderer does (both use geometry.ts).
import { describe, expect, it } from "vitest";
import { drawArea, type Ctx2D } from "./canvas-render";
import { renderPrintSvg } from "./render";
import { defaultTemplateConfig, type Layer } from "./schema";

const area = defaultTemplateConfig().areas[0]; // 12 x 15 in

function recorder() {
  const calls: unknown[][] = [];
  const state = { font: "", fillStyle: "" as unknown, textAlign: "", textBaseline: "" };
  const ctx = new Proxy(state as unknown as Ctx2D, {
    get(target, prop) {
      if (prop in state) return (state as Record<string, unknown>)[prop as string];
      return (...args: unknown[]) => calls.push([prop, ...args]);
    },
    set(_, prop, value) {
      (state as Record<string, unknown>)[prop as string] = value;
      calls.push([`set:${String(prop)}`, value]);
      return true;
    },
  });
  return { ctx, calls };
}

describe("drawArea (canvas)", () => {
  it("draws text at the same size, anchor, baselines and rotation centre as the SVG", () => {
    const layer: Layer = { id: "t", type: "text", text: "Hi\nthere", font: "Inter", color: "#123456", sizePt: 72, align: "right", x: 0.25, y: 0.5, rotation: 15 };
    const { ctx, calls } = recorder();
    drawArea(ctx, area, [layer], { width: 1200, resolveImage: () => null });
    const svg = renderPrintSvg(area, [layer], { width: 1200, resolveImage: () => null });
    expect(svg).toContain('font-size="100"');
    expect(calls).toContainEqual(["set:font", '100px "Inter"']);
    expect(calls).toContainEqual(["set:textAlign", "right"]);
    expect(calls).toContainEqual(["set:fillStyle", "#123456"]);
    const texts = calls.filter((c) => c[0] === "fillText");
    const ys = [...svg.matchAll(/<tspan x="300" y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(texts.map((c) => [c[1], c[2], Math.round((c[3] as number) * 100) / 100])).toEqual([["Hi", 300, ys[0]], ["there", 300, ys[1]]]);
    expect(calls).toContainEqual(["translate", 300, 750]);
    expect(calls).toContainEqual(["rotate", (15 * Math.PI) / 180]);
  });

  it("draws the artwork stretched under the layers and cropped images from their source rectangle", () => {
    const img = { source: "IMG", width: 200, height: 100 };
    const art = { source: "ART", width: 50, height: 60 };
    const layer: Layer = { id: "i", type: "image", uploadId: "u", x: 0.5, y: 0.5, width: 0.5, rotation: 0, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } };
    const { ctx, calls } = recorder();
    drawArea(ctx, area, [layer], { width: 1200, resolveImage: () => img, artwork: art });
    const draws = calls.filter((c) => c[0] === "drawImage");
    expect(draws[0]).toEqual(["drawImage", "ART", 0, 0, 50, 60, 0, 0, 1200, 1500]);
    // Same box as the SVG viewport: 600 x 600 centred on (600, 750), source 100,0 100x100.
    expect(draws[1]).toEqual(["drawImage", "IMG", 100, 0, 100, 100, -300, -300, 600, 600]);
    expect(calls).toContainEqual(["translate", 600, 750]);
  });
});
