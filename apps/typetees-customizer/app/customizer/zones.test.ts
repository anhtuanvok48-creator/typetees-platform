import { describe, expect, it } from "vitest";
import { defaultTemplateConfig, parseDesign, parseTemplateConfig, summarizeDesign, type TemplateConfig } from "./schema";
import { fitSizePt, parseZones, textWidthEm, type PersonalizationZone } from "./zones";
import { renderPrintSvg } from "./render";

const ART = "https://cdn.shopify.com/s/files/1/0001/files/mug-art.png";

function lockedInput(): Record<string, unknown> {
  const base = defaultTemplateConfig();
  return {
    ...base,
    areas: [{ id: "wrap", label: "Wrap", mockupUrl: "", artworkUrl: ART, box: { x: 0.1, y: 0.2, width: 0.8, height: 0.4 }, widthIn: 8.86, heightIn: 3.8 }],
    text: { ...base.text, enabled: false },
    images: { ...base.images, enabled: false },
    dpi: 500,
    zones: [
      {
        id: "name",
        areaId: "wrap",
        label: "Your name",
        kind: "text",
        maxLength: 12,
        uppercase: true,
        required: true,
        font: "Bebas Neue",
        color: "#2457e6",
        box: { x: 0.55, y: 0.6, width: 0.35, height: 0.2 },
        maxSizePt: 48,
        minSizePt: 14,
        align: "center",
      },
      {
        id: "mood",
        areaId: "wrap",
        label: "Mood",
        kind: "choice",
        options: ["Main character energy", "Powered by coffee", "Do not disturb"],
        uppercase: true,
        required: false,
        defaultValue: "Powered by coffee",
        font: "Bebas Neue",
        color: "#111318",
        box: { x: 0.55, y: 0.3, width: 0.4, height: 0.15 },
        maxSizePt: 36,
        minSizePt: 10,
        align: "center",
      },
    ],
  };
}

function locked(): TemplateConfig {
  const parsed = parseTemplateConfig(lockedInput());
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.value;
}

describe("personalization zones", () => {
  it("parses a locked template and normalizes zones", () => {
    const t = locked();
    expect(t.zones).toHaveLength(2);
    expect(t.zones[0].color).toBe("#2457E6");
    expect(t.zones[1].options).toContain("POWERED BY COFFEE");
    expect(t.zones[1].defaultValue).toBe("POWERED BY COFFEE");
    expect(t.areas[0].artworkUrl).toBe(ART);
  });

  it("rejects uploads, free text and more than two zones", () => {
    const input = lockedInput();
    (input.images as { enabled: boolean }).enabled = true;
    (input.text as { enabled: boolean }).enabled = true;
    (input.zones as unknown[]).push({ ...(input.zones as object[])[0], id: "third" });
    const r = parseTemplateConfig(input);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors["images.enabled"]).toBeTruthy();
      expect(r.errors["text.enabled"]).toBeTruthy();
      expect(r.errors.zones).toMatch(/at most 2/);
    }
  });

  it("rejects non-https artwork", () => {
    const input = lockedInput();
    (input.areas as Record<string, unknown>[])[0].artworkUrl = "http://evil.example/a.png";
    const r = parseTemplateConfig(input);
    expect(r.ok).toBe(false);
  });

  it("builds layers from fields and ignores client-sent layers", () => {
    const t = locked();
    const r = parseDesign(
      t,
      { version: 1, areas: { wrap: [{ id: "x", type: "text", text: "HACK", font: "Pacifico", color: "#FF0000", sizePt: 400, x: 0, y: 0, rotation: 0 }] }, fields: { name: "  maya  ", mood: "DO NOT DISTURB", other: "x" } },
      { uploads: new Map() },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const layers = r.value.areas.wrap;
    expect(layers.map((l) => l.id)).toEqual(["zone-name", "zone-mood"]);
    const name = layers[0];
    expect(name.type === "text" && name.text).toBe("MAYA");
    expect(name.type === "text" && name.font).toBe("Bebas Neue");
    expect(name.type === "text" && name.color).toBe("#2457E6");
    expect(r.value.fields).toEqual({ name: "MAYA", mood: "DO NOT DISTURB" });
    expect(summarizeDesign(t, r.value)).toBe("Your name: “MAYA” · Mood: “DO NOT DISTURB”");
  });

  it("prints the default for an empty optional choice and requires required zones", () => {
    const t = locked();
    const missing = parseDesign(t, { fields: { mood: "Powered by coffee" } }, { uploads: new Map() });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors["fields.name"]).toBeTruthy();

    const ok = parseDesign(t, { fields: { name: "Jo" } }, { uploads: new Map() });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.areas.wrap.find((l) => l.id === "zone-mood")).toMatchObject({ text: "POWERED BY COFFEE" });
  });

  it("rejects options outside the list, emoji and text too long to fit", () => {
    const t = locked();
    const r = parseDesign(t, { fields: { name: "Jo😀", mood: "SOMETHING ELSE" } }, { uploads: new Map() });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors["fields.name"]).toMatch(/letters/);
      expect(r.errors["fields.mood"]).toMatch(/available options/);
    }
  });

  it("shrinks long text to fit the box and refuses below the minimum size", () => {
    const zone = locked().zones[0];
    const area = locked().areas[0];
    const short = fitSizePt(zone, "JO", area);
    const long = fitSizePt(zone, "WWWWWWWWWWWW", area);
    // Short text is limited by the box height (or the max size).
    expect(short).toBe(Math.min(zone.maxSizePt, Math.floor(((zone.box.height * area.heightIn * 72) / 1.15) * 10) / 10));
    expect(long).toBeLessThan(short);
    expect(long).toBeGreaterThanOrEqual(zone.minSizePt);
    // Width at the fitted size stays inside the box.
    const boxPt = zone.box.width * area.widthIn * 72;
    expect(textWidthEm(zone.font, "WWWWWWWWWWWW") * long).toBeLessThanOrEqual(boxPt + 0.01);
    const tiny: PersonalizationZone = { ...zone, minSizePt: 40 };
    expect(fitSizePt(tiny, "WWWWWWWWWWWW", area)).toBe(0);
  });

  it("validates zone fields", () => {
    const errors: Record<string, string> = {};
    parseZones([{ id: "Bad Id", areaId: "nope", label: "", kind: "choice", options: ["one"], font: "Comic Sans", color: "blue", box: { x: 0.9, y: 0, width: 0.5, height: 0.1 }, maxSizePt: 2, minSizePt: 1 }], [], errors);
    expect(Object.keys(errors).sort()).toEqual(
      ["zones.0.areaId", "zones.0.box", "zones.0.color", "zones.0.font", "zones.0.id", "zones.0.label", "zones.0.options", "zones.0.size"].sort(),
    );
  });

  it("draws the locked artwork under the text in the print file", () => {
    const t = locked();
    const r = parseDesign(t, { fields: { name: "Maya" } }, { uploads: new Map() });
    if (!r.ok) throw new Error("design");
    const svg = renderPrintSvg(t.areas[0], r.value.areas.wrap, {
      width: 1000,
      resolveImage: () => null,
      artwork: { href: "data:image/png;base64,AAAA", width: 10, height: 4 },
    });
    expect(svg.indexOf("tt-artwork")).toBeGreaterThan(0);
    expect(svg.indexOf("tt-artwork")).toBeLessThan(svg.indexOf(">MAYA<"));
  });

  it("keeps existing free-form templates valid", () => {
    const r = parseTemplateConfig(defaultTemplateConfig());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.zones).toEqual([]);
  });
});
