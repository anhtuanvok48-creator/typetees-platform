import { describe, expect, it } from "vitest";
import { defaultTemplateConfig, type PersonalizationZone } from "../customizer/schema";
import { compileTemplateConfig, StudioCompileError, type CompileInput, type CompileLayer } from "./compile";

const SHOP = "s.myshopify.com";
const SHA = "a".repeat(64);

function layer(over: Partial<CompileLayer> = {}): CompileLayer {
  return {
    areaKey: "wrap", key: "master", role: "master", fileId: "cfile0000000000000000001",
    file: { id: "cfile0000000000000000001", sha256: SHA, kind: "studio_artwork", shop: SHOP },
    x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, blendMode: "normal", ...over,
  };
}

const zone: PersonalizationZone = {
  id: "name", areaId: "wrap", label: "Name", kind: "text", options: [], placeholder: "", defaultValue: "", required: true,
  maxLength: 12, uppercase: true, font: "Bebas Neue", color: "#111111", box: { x: 0.1, y: 0.6, width: 0.4, height: 0.2 },
  maxSizePt: 48, minSizePt: 18, align: "center", rotation: 0,
};

function input(over: Partial<CompileInput> = {}): CompileInput {
  return {
    shop: SHOP,
    productionTemplates: [{ areaKey: "wrap", label: "Wrap", widthMm: "225.00", heightMm: "96.40", dpi: 300, sortOrder: 0 }],
    layers: [layer()],
    profile: { requireDesign: true, zones: [{ key: "name", areaKey: "wrap", sortOrder: 0, definition: zone }] },
    ...over,
  };
}

function problems(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    if (e instanceof StudioCompileError) return e.problems.join(" ");
    throw e;
  }
  throw new Error("expected a compile error");
}

describe("compileTemplateConfig", () => {
  it("builds print areas from production templates, artwork from the master layer and zones from the profile", () => {
    const c = compileTemplateConfig(input());
    expect(c.dpi).toBe(300);
    expect(c.areas).toEqual([
      { id: "wrap", label: "Wrap", mockupUrl: "", box: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, widthIn: 8.8583, heightIn: 3.7953, artworkFileId: "cfile0000000000000000001", artworkSha256: SHA },
    ]);
    expect(c.zones.map((z) => z.id)).toEqual(["name"]);
    expect([c.text.enabled, c.images.enabled, c.requireDesign]).toEqual([false, false, true]);
  });

  it("keeps storefront settings of the current config (photo, print box, preview artwork) and drops areas the base doesn't have", () => {
    const current = defaultTemplateConfig();
    current.areas = [
      { id: "wrap", label: "Old", mockupUrl: "https://cdn.shopify.com/m.png", box: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 }, widthIn: 9, heightIn: 4, artworkUrl: "https://cdn.shopify.com/a.png" },
      { id: "back", label: "Back", mockupUrl: "", box: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 }, widthIn: 9, heightIn: 4 },
    ];
    const c = compileTemplateConfig(input({ current }));
    expect(c.areas).toHaveLength(1);
    expect(c.areas[0]).toMatchObject({ label: "Wrap", mockupUrl: "https://cdn.shopify.com/m.png", box: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 }, artworkUrl: "https://cdn.shopify.com/a.png", widthIn: 8.8583 });
  });

  it("without a profile keeps the current text and image rules and has no zones", () => {
    const current = defaultTemplateConfig();
    current.text.enabled = true;
    const c = compileTemplateConfig(input({ profile: null, current }));
    expect(c.zones).toEqual([]);
    expect(c.text.enabled).toBe(true);
  });

  it("leaves an area without artwork blank, and ignores original/preview layers", () => {
    const c = compileTemplateConfig(input({ layers: [layer({ role: "preview", key: "p" }), layer({ role: "original", key: "o" })] }));
    expect(c.areas[0].artworkFileId).toBeUndefined();
  });

  it("refuses what it can't print exactly", () => {
    expect(problems(() => compileTemplateConfig(input({ layers: [layer({ scale: 0.8 })] })))).toMatch(/full-bleed/);
    expect(problems(() => compileTemplateConfig(input({ layers: [layer(), layer({ key: "badge", role: "placed" })] })))).toMatch(/full-bleed/);
    expect(problems(() => compileTemplateConfig(input({ layers: [layer({ file: { ...layer().file, shop: "other.myshopify.com" } })] })))).toMatch(/another shop/);
    expect(problems(() => compileTemplateConfig(input({ layers: [layer({ file: { ...layer().file, kind: "upload" } })] })))).toMatch(/studio_artwork/);
    expect(problems(() => compileTemplateConfig(input({ layers: [layer({ areaKey: "front" })] })))).toMatch(/doesn't have/);
    expect(problems(() => compileTemplateConfig(input({ productionTemplates: [] })))).toMatch(/no production templates/);
    expect(problems(() => compileTemplateConfig(input({
      productionTemplates: [
        { areaKey: "wrap", label: "Wrap", widthMm: 225, heightMm: 96.4, dpi: 300, sortOrder: 0 },
        { areaKey: "back", label: "Back", widthMm: 100, heightMm: 100, dpi: 150, sortOrder: 1 },
      ],
    })))).toMatch(/one DPI/);
    expect(problems(() => compileTemplateConfig(input({ profile: { requireDesign: true, zones: [{ key: "name", areaKey: "wrap", sortOrder: 0, definition: { ...zone, id: "other" } }] } })))).toMatch(/doesn't match/);
    // Whatever the customizer itself rejects is reported too (here: a zone outside the area).
    expect(problems(() => compileTemplateConfig(input({ profile: { requireDesign: true, zones: [{ key: "name", areaKey: "wrap", sortOrder: 0, definition: { ...zone, box: { x: 0.9, y: 0.9, width: 0.5, height: 0.5 } } }] } })))).toMatch(/zones/);
  });
});
