import { describe, expect, it } from "vitest";
import {
  decodeList,
  isProductGid,
  parseList,
  parseTemplateForm,
  toLineItemProperties,
  toMetafieldValue,
  validateDesign,
  type TemplateConfig,
} from "./config";

const template: TemplateConfig = {
  enabled: true,
  printAreas: ["Front", "Back"],
  fonts: ["Inter", "Pacifico"],
  colors: ["#000000", "#FFFFFF"],
  maxTextLength: 10,
};

describe("parseList", () => {
  it("splits on commas and newlines, trims and dedupes", () => {
    expect(parseList(" Front, Back\nFront ,, ")).toEqual(["Front", "Back"]);
  });
  it("returns [] for non-strings", () => {
    expect(parseList(undefined)).toEqual([]);
  });
});

describe("isProductGid", () => {
  it("accepts product GIDs only", () => {
    expect(isProductGid("gid://shopify/Product/123")).toBe(true);
    expect(isProductGid("gid://shopify/ProductVariant/123")).toBe(false);
    expect(isProductGid("123")).toBe(false);
  });
});

describe("parseTemplateForm", () => {
  it("parses a valid form", () => {
    const result = parseTemplateForm({
      enabled: "on",
      printAreas: "Front, Back",
      fonts: "Inter",
      colors: "#000000, #ffffff",
      maxTextLength: "25",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        enabled: true,
        printAreas: ["Front", "Back"],
        fonts: ["Inter"],
        colors: ["#000000", "#FFFFFF"],
        maxTextLength: 25,
      },
    });
  });

  it("treats a missing checkbox as disabled", () => {
    const result = parseTemplateForm({
      printAreas: "Front",
      fonts: "Inter",
      colors: "#000000",
      maxTextLength: "5",
    });
    expect(result.ok && result.value.enabled).toBe(false);
  });

  it("reports every invalid field", () => {
    const result = parseTemplateForm({
      printAreas: "",
      fonts: " ",
      colors: "red, #12345",
      maxTextLength: "0",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual([
        "colors",
        "fonts",
        "maxTextLength",
        "printAreas",
      ]);
      expect(result.errors.colors).toContain("RED");
    }
  });

  it("rejects fractional and too-large lengths", () => {
    const base = { printAreas: "Front", fonts: "Inter", colors: "#000000" };
    expect(parseTemplateForm({ ...base, maxTextLength: "2.5" }).ok).toBe(false);
    expect(parseTemplateForm({ ...base, maxTextLength: "101" }).ok).toBe(false);
  });
});

describe("validateDesign", () => {
  const good = { text: " Hello ", font: "Inter", color: "#ffffff", printArea: "Back" };

  it("accepts and normalizes a valid design", () => {
    expect(validateDesign(template, good)).toEqual({
      ok: true,
      value: { text: "Hello", font: "Inter", color: "#FFFFFF", printArea: "Back" },
    });
  });

  it("rejects options outside the template", () => {
    const result = validateDesign(template, {
      text: "Hi",
      font: "Comic Sans",
      color: "#FF0000",
      printArea: "Sleeve",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["color", "font", "printArea"]);
  });

  it("enforces the text length in characters, not bytes", () => {
    expect(validateDesign(template, { ...good, text: "😀".repeat(10) }).ok).toBe(true);
    expect(validateDesign(template, { ...good, text: "x".repeat(11) }).ok).toBe(false);
  });

  it("rejects empty text and angle brackets", () => {
    expect(validateDesign(template, { ...good, text: "   " }).ok).toBe(false);
    expect(validateDesign(template, { ...good, text: "<b>hi</b>" }).ok).toBe(false);
  });

  it("rejects everything when the template is disabled", () => {
    const result = validateDesign({ ...template, enabled: false }, good);
    expect(result).toEqual({
      ok: false,
      errors: { template: "Customization is turned off for this product." },
    });
  });
});

describe("serialization helpers", () => {
  it("toMetafieldValue round-trips the config", () => {
    expect(JSON.parse(toMetafieldValue(template))).toEqual(template);
  });

  it("decodeList tolerates bad JSON and non-strings", () => {
    expect(decodeList('["a", 1, "b"]')).toEqual(["a", "b"]);
    expect(decodeList("not json")).toEqual([]);
    expect(decodeList(null)).toEqual([]);
  });

  it("toLineItemProperties adds the hidden design id only when given", () => {
    const design = { text: "Hi", font: "Inter", color: "#000000", printArea: "Front" };
    expect(toLineItemProperties(design)).not.toHaveProperty("_design_id");
    expect(toLineItemProperties(design, "d1")._design_id).toBe("d1");
  });
});
