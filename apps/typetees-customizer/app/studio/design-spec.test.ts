import { describe, expect, it } from "vitest";
import { areaNumbers, closestAiRatio, designGuideSvg, designSpecMarkdown, specFileName, type SpecInput } from "./design-spec";

const mug: SpecInput = {
  base: { key: "mug-11oz-two-tone", version: 1, name: "11oz Two-Tone Mug", category: "mug", supplier: "PrintDoors", supplierProductId: "2891" },
  variants: [{ key: "black", mockupColours: { handle: "#1b1c1f", inside: "#1b1c1f" } }, { key: "white", mockupColours: {} }],
  areas: [{ areaKey: "wrap", label: "Mug wrap", widthMm: 225, heightMm: 96.37, dpi: 500, bleedMm: null, safeInsetMm: null, wraps: true }],
  generatedAt: new Date("2026-12-14T00:00:00Z"),
};
const profile: SpecInput["profile"] = {
  key: "mood-name",
  version: 1,
  name: "Mood + name",
  zones: [
    { id: "name", label: "Your name", kind: "text", areaId: "wrap", box: { x: 0.6222, y: 0.7056, width: 0.2667, height: 0.1245 }, font: "Bebas Neue", color: "#111318", maxLength: 12, uppercase: true, options: [] },
  ],
};

describe("design spec", () => {
  it("computes the master size, the 300 dpi floor and the AI ratio of a mug wrap", () => {
    const n = areaNumbers(mug.areas[0]);
    expect(n.px).toEqual({ width: 4429, height: 1897 });
    expect(n.minPx).toEqual({ width: 2657, height: 1138 });
    expect(n.ai).toMatchObject({ name: "21:9" });
    expect(n.ai.offPercent).toBeLessThan(0.2);
    expect(closestAiRatio(1).name).toBe("1:1");
    expect(closestAiRatio(0.8).name).toBe("4:5");
  });

  it("writes the spec without personalization, marking recommendations UNVERIFIED", () => {
    const md = designSpecMarkdown(mug);
    expect(md).toContain("# Design spec: 11oz Two-Tone Mug");
    expect(md).toContain("**4429 × 1897 px** at 500 dpi, PNG, sRGB");
    expect(md).toContain("closest AI ratio **21:9**");
    expect(md).toContain("5 mm from every edge (98 px) · recommendation, UNVERIFIED");
    expect(md).toContain("at least 15 mm (295 px) from both side edges");
    expect(md).toContain("None: the file is the whole printed wrap");
    expect(md).toContain("## Personalization\n\nNone");
    expect(md).toContain("| black | #1b1c1f | #1b1c1f |");
    expect(md).toContain("Set the aspect ratio to **21:9**");
    expect(md).toContain("design-spec-mug-11oz-two-tone-v1-guide.png");
    expect(md).not.toContain("KEEP EMPTY");
  });

  it("uses stored safe margin and bleed when the base has them", () => {
    const md = designSpecMarkdown({ ...mug, areas: [{ ...mug.areas[0], safeInsetMm: 4, bleedMm: 2, wraps: false }] });
    expect(md).toContain("| Safe margin | 4 mm from every edge (79 px) |");
    expect(md).toContain("| Bleed | 2 mm |");
    expect(md).not.toContain("Seam and handle");
  });

  it("lists personalization boxes in mm and px and draws them on the guide", () => {
    const input = { ...mug, profile };
    const md = designSpecMarkdown(input);
    expect(md).toContain("| Your name (`name`) | wrap | x 140, y 68, 60 × 12 | x 2756, y 1339, 1181 × 236 | up to 12 characters, capitals, Bebas Neue, #111318 |");
    expect(md).toContain("Leave the marked boxes empty");
    expect(specFileName(input, "md")).toBe("design-spec-mug-11oz-two-tone-v1-mood-name.md");
    const svg = designGuideSvg(input);
    expect(svg).toMatch(/^<svg [^>]*width="4429" height="1897"/);
    expect(svg).toContain("YOUR NAME (KEEP EMPTY)");
    expect(svg).toContain("HANDLE / SEAM");
    expect(designGuideSvg(mug)).not.toContain("KEEP EMPTY");
  });
});
