// Pure customizer rules shared by the admin UI, the app proxy and tests.
// No database or Shopify calls in this file.

export const DEFAULT_FONTS = ["Inter", "Bebas Neue", "Pacifico"];
export const DEFAULT_COLORS = ["#000000", "#FFFFFF", "#D72C0D"];
export const DEFAULT_PRINT_AREAS = ["Front", "Back"];
export const DEFAULT_MAX_TEXT_LENGTH = 30;
export const MAX_TEXT_LENGTH_LIMIT = 100;

const HEX_COLOR = /^#[0-9A-F]{6}$/;
const PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/;

export interface TemplateConfig {
  enabled: boolean;
  printAreas: string[];
  fonts: string[];
  colors: string[];
  maxTextLength: number;
}

export interface DesignInput {
  printArea: string;
  text: string;
  font: string;
  color: string;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; errors: Record<string, string> };

/** Splits a comma- or newline-separated list, trims, drops blanks and duplicates. */
export function parseList(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,\n]/)) {
    const item = part.trim();
    if (item) seen.add(item);
  }
  return [...seen];
}

export function isProductGid(value: unknown): value is string {
  return typeof value === "string" && PRODUCT_GID.test(value);
}

/** Validates the admin form for a template. */
export function parseTemplateForm(form: {
  enabled?: unknown;
  printAreas?: unknown;
  fonts?: unknown;
  colors?: unknown;
  maxTextLength?: unknown;
}): Result<TemplateConfig> {
  const errors: Record<string, string> = {};

  const printAreas = parseList(form.printAreas);
  if (printAreas.length === 0) errors.printAreas = "Add at least one print area.";

  const fonts = parseList(form.fonts);
  if (fonts.length === 0) errors.fonts = "Add at least one font.";

  const colors = parseList(form.colors).map((c) => c.toUpperCase());
  const badColors = colors.filter((c) => !HEX_COLOR.test(c));
  if (colors.length === 0) {
    errors.colors = "Add at least one color.";
  } else if (badColors.length > 0) {
    errors.colors = `Use 6-digit hex colors like #000000. Invalid: ${badColors.join(", ")}`;
  }

  const max = Number(form.maxTextLength);
  if (!Number.isInteger(max) || max < 1 || max > MAX_TEXT_LENGTH_LIMIT) {
    errors.maxTextLength = `Enter a whole number from 1 to ${MAX_TEXT_LENGTH_LIMIT}.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      enabled: form.enabled === true || form.enabled === "on" || form.enabled === "true",
      printAreas,
      fonts,
      colors,
      maxTextLength: max,
    },
  };
}

/** Checks a customer's design against the product's template. */
export function validateDesign(
  template: TemplateConfig,
  input: Partial<Record<keyof DesignInput, unknown>>,
): Result<DesignInput> {
  const errors: Record<string, string> = {};
  if (!template.enabled) {
    return { ok: false, errors: { template: "Customization is turned off for this product." } };
  }

  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) errors.text = "Enter your text.";
  else if ([...text].length > template.maxTextLength) {
    errors.text = `Keep it to ${template.maxTextLength} characters or fewer.`;
  } else if (/[<>]/.test(text)) {
    errors.text = "Text can't contain < or >.";
  }

  const printArea = String(input.printArea ?? "");
  if (!template.printAreas.includes(printArea)) errors.printArea = "Choose a print area.";

  const font = String(input.font ?? "");
  if (!template.fonts.includes(font)) errors.font = "Choose a font.";

  const color = String(input.color ?? "").toUpperCase();
  if (!template.colors.includes(color)) errors.color = "Choose a color.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { text, printArea, font, color } };
}

/** The JSON stored in the product's $app:customizer metafield and read by the theme block. */
export function toMetafieldValue(config: TemplateConfig): string {
  return JSON.stringify({
    enabled: config.enabled,
    printAreas: config.printAreas,
    fonts: config.fonts,
    colors: config.colors,
    maxTextLength: config.maxTextLength,
  });
}

/** Decodes a JSON string-array column, tolerating bad data. */
export function decodeList(raw: string | null | undefined): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** Cart line item properties for a design. A leading underscore hides a property at checkout. */
export function toLineItemProperties(design: DesignInput, designId?: string) {
  return {
    "Custom text": design.text,
    Font: design.font,
    Color: design.color,
    "Print area": design.printArea,
    ...(designId ? { _design_id: designId } : {}),
  };
}
