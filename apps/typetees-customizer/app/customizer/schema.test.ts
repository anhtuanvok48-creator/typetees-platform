import { describe, expect, it } from "vitest";
import {
  defaultTemplateConfig,
  parseDesign,
  parseTemplateConfig,
  readTemplateConfig,
  slugifyAreaId,
  summarizeDesign,
  toStorefrontConfig,
  uploadIdsOf,
  type TemplateConfig,
  type UploadInfo,
} from "./schema";

const tpl = (): TemplateConfig => defaultTemplateConfig();
const UPLOAD = "cupload0000000000001";
const uploads = new Map<string, UploadInfo>([[UPLOAD, { id: UPLOAD, width: 3600, height: 3600 }]]);

const text = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  type: "text",
  text: "Team 2026",
  font: "Inter",
  color: "#0b7a3e",
  sizePt: 48,
  align: "center",
  x: 0.5,
  y: 0.5,
  rotation: 0,
  ...over,
});
const image = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  type: "image",
  uploadId: UPLOAD,
  x: 0.5,
  y: 0.4,
  width: 0.5,
  rotation: 0,
  ...over,
});

describe("parseTemplateConfig", () => {
  it("accepts the defaults", () => {
    const r = parseTemplateConfig(defaultTemplateConfig());
    expect(r.ok).toBe(true);
  });

  it("derives area ids from labels and rejects duplicates", () => {
    const c = tpl();
    c.areas = [
      { ...c.areas[0], id: "", label: "Left Sleeve" },
      { ...c.areas[1], id: "left-sleeve", label: "Other" },
    ];
    const r = parseTemplateConfig(c);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors["areas.1.id"]).toMatch(/different/);
  });

  it("rejects boxes outside the mockup, unknown fonts, bad colors, bad sizes, non-https mockups", () => {
    const c = tpl();
    c.areas[0].box = { x: 0.8, y: 0.1, width: 0.4, height: 0.5 };
    c.areas[0].mockupUrl = "javascript:alert(1)";
    c.text.fonts = ["Comic Sans"];
    c.text.colors = ["green"];
    c.text.minSizePt = 200;
    c.text.maxSizePt = 100;
    c.dpi = 72;
    const r = parseTemplateConfig(c);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors)).toEqual(
        expect.arrayContaining(["areas.0.box", "areas.0.mockupUrl", "text.fonts", "text.colors", "text.size", "dpi"]),
      );
    }
  });

  it("requires text or images", () => {
    const c = tpl();
    c.text.enabled = false;
    c.images.enabled = false;
    const r = parseTemplateConfig(c);
    expect(!r.ok && r.errors.form).toBeTruthy();
  });

  it("readTemplateConfig falls back to disabled defaults on bad data", () => {
    expect(readTemplateConfig("{}").enabled).toBe(false);
    expect(readTemplateConfig("nope").areas.length).toBeGreaterThan(0);
    expect(readTemplateConfig(JSON.stringify(tpl())).enabled).toBe(true);
  });

  it("slugifies labels", () => {
    expect(slugifyAreaId("Front Pocket!")).toBe("front-pocket");
    expect(slugifyAreaId("***")).toBe("area");
  });

  it("toStorefrontConfig exposes accepted upload types", () => {
    expect(toStorefrontConfig(tpl()).images.accept).toContain("image/png");
  });

  it("accepts a Studio artwork file reference only as an id plus sha256, and keeps it off the storefront", () => {
    const c = defaultTemplateConfig();
    c.areas[0] = { ...c.areas[0], artworkFileId: "cabcdefghij0123456789xyz", artworkSha256: "F".repeat(64) };
    const ok = parseTemplateConfig(c);
    expect(ok.ok && ok.value.areas[0].artworkSha256).toBe("f".repeat(64));
    expect(JSON.stringify(toStorefrontConfig(ok.ok ? ok.value : c))).not.toContain("cabcdefghij0123456789xyz");
    const bad = parseTemplateConfig({ ...c, areas: [{ ...c.areas[0], artworkSha256: "nope" }] });
    expect(bad.ok ? null : bad.errors["areas.0.artworkFile"]).toMatch(/Studio artwork/);
    const missing = parseTemplateConfig({ ...c, areas: [{ ...c.areas[0], artworkSha256: undefined }] });
    expect(missing.ok).toBe(false);
  });
});

describe("parseDesign", () => {
  it("accepts and normalizes a valid multi-area design", () => {
    const r = parseDesign(tpl(), { areas: { front: [text()], back: [image()] } }, { uploads });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.areas.front[0]).toMatchObject({ color: "#0B7A3E", text: "Team 2026" });
      expect(r.value.areas.back[0]).toMatchObject({ type: "image", uploadId: UPLOAD });
    }
  });

  it("keeps an optional image crop, drops a full-image crop and rejects out-of-range crops", () => {
    const crop = { x: 0.25, y: 0.1, width: 0.5, height: 0.5 };
    const r = parseDesign(tpl(), { areas: { back: [image({ crop })] } }, { uploads });
    expect(r.ok && r.value.areas.back[0]).toMatchObject({ crop });
    // Designs saved before crops existed have none; a full crop is stored the same way.
    const full = parseDesign(tpl(), { areas: { back: [image({ crop: { x: 0, y: 0, width: 1, height: 1 } })] } }, { uploads });
    expect(full.ok && "crop" in full.value.areas.back[0]).toBe(false);
    for (const bad of [{ x: 0.8, y: 0, width: 0.5, height: 0.5 }, { x: 0, y: 0, width: 0.1, height: 0.1 }, { x: 0, y: 0, width: "a", height: 1 }, "x"]) {
      const b = parseDesign(tpl(), { areas: { back: [image({ crop: bad })] } }, { uploads });
      expect(!b.ok && b.errors["areas.back.0.crop"]).toMatch(/crop/);
    }
  });

  it("checks print resolution on the cropped part of the image", () => {
    // 3600 px over 0.5 x 12 in = 600 DPI; a 25% crop leaves 150 DPI (the minimum), smaller fails.
    const c = tpl();
    expect(parseDesign(c, { areas: { back: [image({ crop: { x: 0, y: 0, width: 0.25, height: 0.25 } })] } }, { uploads }).ok).toBe(true);
    const wide = parseDesign(c, { areas: { back: [image({ width: 0.6, crop: { x: 0, y: 0, width: 0.25, height: 0.25 } })] } }, { uploads });
    expect(!wide.ok && wide.errors["areas.back.0.width"]).toMatch(/too small/);
  });

  it("requires at least one layer when the template says so", () => {
    const r = parseDesign(tpl(), { areas: {} }, { uploads });
    expect(!r.ok && r.errors.form).toMatch(/Add text or an image/);
    const c = tpl();
    c.requireDesign = false;
    expect(parseDesign(c, { areas: {} }, { uploads }).ok).toBe(true);
  });

  it("rejects unknown areas, fonts, colors, sizes and positions", () => {
    const r = parseDesign(
      tpl(),
      {
        areas: {
          sleeve: [text()],
          front: [text({ font: "Papyrus", color: "#123456", sizePt: 999, x: 1.5 })],
        },
      },
      { uploads },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(
        ["areas.front.0.color", "areas.front.0.font", "areas.front.0.position", "areas.front.0.sizePt", "areas.sleeve"].sort(),
      );
    }
  });

  it("allows custom colors only when enabled", () => {
    const c = tpl();
    expect(parseDesign(c, { areas: { front: [text({ color: "#123456" })] } }, { uploads }).ok).toBe(false);
    c.text.allowCustomColor = true;
    expect(parseDesign(c, { areas: { front: [text({ color: "#123456" })] } }, { uploads }).ok).toBe(true);
  });

  it("enforces text length (code points) and line count", () => {
    const c = tpl();
    c.text.maxLength = 5;
    c.text.maxLines = 2;
    expect(parseDesign(c, { areas: { front: [text({ text: "😀😀😀😀😀" })] } }, { uploads }).ok).toBe(true);
    expect(parseDesign(c, { areas: { front: [text({ text: "123456" })] } }, { uploads }).ok).toBe(false);
    expect(parseDesign(c, { areas: { front: [text({ text: "a\nb\nc" })] } }, { uploads }).ok).toBe(false);
  });

  it("rejects control characters", () => {
    expect(parseDesign(tpl(), { areas: { front: [text({ text: "a\u0007b" })] } }, { uploads }).ok).toBe(false);
  });

  it("rejects uploads the shop doesn't own", () => {
    const r = parseDesign(tpl(), { areas: { front: [image({ uploadId: "cupload0000000000999" })] } }, { uploads });
    expect(!r.ok && r.errors["areas.front.0.uploadId"]).toBeTruthy();
  });

  it("enforces minimum print DPI for images", () => {
    // 3600px across 12in at width 1.0 = 300 DPI; small image at full width fails.
    const small = new Map([[UPLOAD, { id: UPLOAD, width: 900, height: 900 }]]);
    expect(parseDesign(tpl(), { areas: { front: [image({ width: 1 })] } }, { uploads: small }).ok).toBe(false);
    expect(parseDesign(tpl(), { areas: { front: [image({ width: 0.4 })] } }, { uploads: small }).ok).toBe(true);
  });

  it("enforces layer limits per area and duplicate ids", () => {
    const c = tpl();
    c.text.maxLayersPerArea = 1;
    const r = parseDesign(c, { areas: { front: [text(), text({ id: "t2" })] } }, { uploads });
    expect(!r.ok && r.errors["areas.front.text"]).toBeTruthy();
    const d = parseDesign(tpl(), { areas: { front: [text(), text()] } }, { uploads });
    expect(!d.ok && d.errors["areas.front.1.id"]).toBeTruthy();
  });

  it("rejects everything when disabled, and layers of disallowed types", () => {
    const c = tpl();
    c.enabled = false;
    expect(parseDesign(c, { areas: { front: [text()] } }, { uploads }).ok).toBe(false);
    const d = tpl();
    d.images.enabled = false;
    expect(parseDesign(d, { areas: { front: [image()] } }, { uploads }).ok).toBe(false);
  });
});

describe("design helpers", () => {
  it("lists upload ids and summarizes", () => {
    const doc = { version: 1 as const, areas: { front: [text(), image()] as never } };
    expect(uploadIdsOf(doc)).toEqual([UPLOAD]);
    expect(summarizeDesign(tpl(), doc)).toBe("Front: “Team 2026”, 1 image");
  });
});
