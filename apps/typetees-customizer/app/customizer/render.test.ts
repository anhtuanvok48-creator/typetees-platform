import { describe, expect, it } from "vitest";
import { areaHeightFor, escapeXml, pxPerPt, renderMockupSvg, renderPrintSvg } from "./render";
import { defaultTemplateConfig, type Layer } from "./schema";

const area = defaultTemplateConfig().areas[0]; // 12 x 15 in
const layers: Layer[] = [
  { id: "t1", type: "text", text: "Hi <&> \"there\"\nline 2", font: "Inter", color: "#000000", sizePt: 72, align: "left", x: 0.5, y: 0.5, rotation: 15 },
  { id: "i1", type: "image", uploadId: "u1", x: 0.5, y: 0.25, width: 0.5, rotation: 0 },
];
const resolveImage = (id: string) => (id === "u1" ? { href: "data:image/png;base64,AAAA", width: 200, height: 100 } : null);

describe("render", () => {
  it("sizes the print SVG from the physical aspect ratio", () => {
    const svg = renderPrintSvg(area, layers, { width: 3600, resolveImage });
    expect(svg).toContain('width="3600" height="4500"');
    expect(areaHeightFor(area, 1200)).toBe(1500);
  });

  it("converts points to pixels at print resolution (72pt = 1in = 300px at 300 DPI)", () => {
    expect(pxPerPt(area, 3600) * 72).toBe(300);
    expect(renderPrintSvg(area, layers, { width: 3600, resolveImage })).toContain('font-size="300"');
  });

  it("escapes text and draws multiple lines, alignment and rotation", () => {
    const svg = renderPrintSvg(area, layers, { width: 1200, resolveImage });
    expect(svg).toContain("Hi &lt;&amp;&gt; &quot;there&quot;");
    expect(svg).not.toContain("<&>");
    expect(svg.match(/<tspan/g)).toHaveLength(2);
    expect(svg).toContain('text-anchor="start"');
    expect(svg).toContain("rotate(15 600 750)");
  });

  it("places images centered with the upload's aspect ratio and skips unknown uploads", () => {
    const svg = renderPrintSvg(area, [...layers, { id: "i2", type: "image", uploadId: "zz", x: 0.5, y: 0.5, width: 1, rotation: 0 }], { width: 1200, resolveImage });
    expect(svg).toContain('x="300" y="225" width="600" height="300"');
    expect(svg.match(/<image/g)).toHaveLength(1);
  });

  it("clips layers to the print area and adds guides only when asked", () => {
    const svg = renderPrintSvg(area, layers, { width: 1200, resolveImage });
    expect(svg).toContain("clip-path=");
    expect(svg).not.toContain("stroke-dasharray");
    expect(renderPrintSvg(area, layers, { width: 1200, resolveImage, guides: true })).toContain("stroke-dasharray");
  });

  it("places the design on the mockup photo at the print box", () => {
    const svg = renderMockupSvg(area, layers, { href: "https://cdn.shopify.com/tee.png", width: 1000, height: 1000 }, { width: 1000, resolveImage });
    expect(svg).toContain('href="https://cdn.shopify.com/tee.png"');
    expect(svg).toContain("translate(300 220)");
  });

  it("escapeXml covers all special characters", () => {
    expect(escapeXml(`<a href='x'>&"`)).toBe("&lt;a href=&apos;x&apos;&gt;&amp;&quot;");
  });

  it("draws a cropped image through a nested viewport and keeps uncropped markup unchanged", () => {
    const cropped: Layer = { id: "c1", type: "image", uploadId: "u1", x: 0.5, y: 0.5, width: 0.5, rotation: 30, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } };
    const svg = renderPrintSvg(area, [cropped], { width: 1200, resolveImage });
    // Visible half: 100 x 100 source px shown 600 px wide (square), centred, rotated as a group.
    expect(svg).toContain('<g data-layer="c1" transform="rotate(30 600 750)">');
    expect(svg).toContain('<svg x="300" y="450" width="600" height="600" viewBox="100 0 100 100" preserveAspectRatio="none" overflow="hidden">');
    expect(svg).toContain('<image href="data:image/png;base64,AAAA" width="200" height="100" preserveAspectRatio="none"/>');
    const plain = renderPrintSvg(area, [layers[1]], { width: 1200, resolveImage });
    expect(plain).toContain('<image data-layer="i1" href="data:image/png;base64,AAAA" x="300" y="225" width="600" height="300" preserveAspectRatio="none"/>');
  });
});
