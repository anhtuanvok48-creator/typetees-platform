// Customizer data contracts and validation, shared by the admin, the app proxy,
// the print renderer and the storefront bundle. Pure: no Node, DB or DOM APIs.

import { FONT_FAMILIES } from "./fonts";
import { buildZoneDesign, parseZones, type PersonalizationZone } from "./zones";

export type { PersonalizationZone } from "./zones";

// ---------------------------------------------------------------------------
// Template (merchant settings per product)
// ---------------------------------------------------------------------------

/** A rectangle in fractions (0..1) of the mockup image. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PrintArea {
  /** Stable id, e.g. "front". Lowercase letters, digits and dashes. */
  id: string;
  label: string;
  /** Product photo for this side. When empty the storefront uses the variant image. */
  mockupUrl: string;
  /** Where the printable region sits on the mockup photo. */
  box: Box;
  /** Physical print size. */
  widthIn: number;
  heightIn: number;
  /**
   * Locked artwork printed under the customer's text, an https image on the
   * Shopify CDN at print resolution. Empty for blank products.
   */
  artworkUrl?: string;
  /**
   * Typetees Studio: the approved artwork file (StoredFile id, kind
   * studio_artwork) printed instead of artworkUrl, and its sha256. Server-only:
   * never sent to the storefront. artworkUrl stays as the storefront preview.
   */
  artworkFileId?: string;
  artworkSha256?: string;
}

export type Align = "left" | "center" | "right";

export interface TextRules {
  enabled: boolean;
  fonts: string[];
  colors: string[];
  allowCustomColor: boolean;
  minSizePt: number;
  maxSizePt: number;
  maxLength: number;
  maxLines: number;
  maxLayersPerArea: number;
}

export interface ImageRules {
  enabled: boolean;
  maxFileMb: number;
  /** Uploads printed below this resolution are rejected. */
  minDpi: number;
  maxLayersPerArea: number;
}

export interface TemplateConfig {
  enabled: boolean;
  areas: PrintArea[];
  text: TextRules;
  images: ImageRules;
  /** Print resolution for generated files. */
  dpi: number;
  /** Require at least one layer somewhere before add to cart. */
  requireDesign: boolean;
  /**
   * Personalization zones. When present the product is "locked": customers
   * fill these fields only, with no free text layers and no uploads.
   */
  zones: PersonalizationZone[];
}

export const LIMITS = {
  maxAreas: 6,
  maxLayersPerArea: 10,
  maxTextLength: 200,
  maxLines: 6,
  minSizePt: 6,
  maxSizePt: 400,
  maxFileMb: 25,
  maxPrintIn: 40,
  dpiOptions: [150, 200, 300, 400, 500] as number[],
};

export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export function defaultTemplateConfig(): TemplateConfig {
  return {
    enabled: true,
    areas: [
      {
        id: "front",
        label: "Front",
        mockupUrl: "",
        box: { x: 0.3, y: 0.22, width: 0.4, height: 0.5 },
        widthIn: 12,
        heightIn: 15,
      },
      {
        id: "back",
        label: "Back",
        mockupUrl: "",
        box: { x: 0.3, y: 0.18, width: 0.4, height: 0.55 },
        widthIn: 12,
        heightIn: 16,
      },
    ],
    text: {
      enabled: true,
      fonts: ["Inter", "Bebas Neue", "Pacifico", "Permanent Marker"],
      colors: ["#000000", "#FFFFFF", "#0B7A3E", "#D72C0D", "#1F4FD8"],
      allowCustomColor: false,
      minSizePt: 18,
      maxSizePt: 160,
      maxLength: 40,
      maxLines: 3,
      maxLayersPerArea: 3,
    },
    images: { enabled: true, maxFileMb: 15, minDpi: 150, maxLayersPerArea: 2 },
    dpi: 300,
    requireDesign: true,
    zones: [],
  };
}

// ---------------------------------------------------------------------------
// Design (what a customer made)
// ---------------------------------------------------------------------------

export interface TextLayer {
  id: string;
  type: "text";
  text: string;
  font: string;
  color: string;
  sizePt: number;
  align: Align;
  /** Center of the layer in fractions (0..1) of the print area. */
  x: number;
  y: number;
  rotation: number;
}

export interface ImageLayer {
  id: string;
  type: "image";
  /** Upload id returned by the upload endpoint. */
  uploadId: string;
  x: number;
  y: number;
  /** Width as a fraction of the print area width. Height follows the (cropped) image aspect ratio. */
  width: number;
  rotation: number;
  /**
   * Optional crop of the original upload, in fractions (0..1) of the image.
   * Added in 2026-12 (additive): absent means the whole image, so designs
   * saved before it keep printing exactly as before. The original upload is
   * never modified; the crop is applied when the print file is rendered.
   */
  crop?: ImageCrop;
}

export interface ImageCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Smallest crop side, as a fraction of the image (a 4x zoom). */
export const MIN_CROP = 0.25;

export type Layer = TextLayer | ImageLayer;

export interface DesignDocument {
  version: 1;
  /** Layers per print area id. Areas without layers may be omitted. */
  areas: Record<string, Layer[]>;
  /** Locked products: the customer's value per personalization zone id. */
  fields?: Record<string, string>;
}

/** What the server knows about an uploaded image, used to check a design. */
export interface UploadInfo {
  id: string;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export type Errors = Record<string, string>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

const HEX = /^#[0-9A-F]{6}$/;
const AREA_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
const LAYER_ID = /^[A-Za-z0-9_-]{1,40}$/;
const UPLOAD_ID = /^[a-z0-9]{10,40}$/;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function num(v: unknown): number {
  return typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
}

function inRange(v: number, min: number, max: number) {
  return Number.isFinite(v) && v >= min && v <= max;
}

function isInt(v: number, min: number, max: number) {
  return Number.isInteger(v) && v >= min && v <= max;
}

export function normalizeHex(v: unknown): string {
  return typeof v === "string" ? v.trim().toUpperCase() : "";
}

export function isHexColor(v: unknown): boolean {
  return HEX.test(normalizeHex(v));
}

/** Counts user-perceived characters closely enough for limits (code points). */
export function charLength(s: string): number {
  return [...s].length;
}

export function slugifyAreaId(label: string): string {
  return (
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "area"
  );
}

/** Allows only https (or protocol-relative Shopify CDN) image URLs for mockups. */
const FILE_ID = /^[a-z0-9]{20,40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export function isSafeImageUrl(v: unknown): boolean {
  if (typeof v !== "string" || v === "") return v === "";
  try {
    const url = new URL(v.startsWith("//") ? `https:${v}` : v);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Pixel size of an area's print file at the template's DPI. */
export function printPixels(area: PrintArea, dpi: number) {
  return { width: Math.round(area.widthIn * dpi), height: Math.round(area.heightIn * dpi) };
}

// ---------------------------------------------------------------------------
// Template validation
// ---------------------------------------------------------------------------

export function parseTemplateConfig(input: unknown): Result<TemplateConfig> {
  const errors: Errors = {};
  if (!isObj(input)) return { ok: false, errors: { form: "Invalid settings." } };

  // Areas
  const rawAreas = Array.isArray(input.areas) ? input.areas : [];
  const areas: PrintArea[] = [];
  if (rawAreas.length === 0) errors.areas = "Add at least one print area.";
  if (rawAreas.length > LIMITS.maxAreas) errors.areas = `Use at most ${LIMITS.maxAreas} print areas.`;
  const seen = new Set<string>();
  rawAreas.slice(0, LIMITS.maxAreas).forEach((a, i) => {
    const p = `areas.${i}`;
    if (!isObj(a)) {
      errors[p] = "Invalid print area.";
      return;
    }
    const label = typeof a.label === "string" ? a.label.trim() : "";
    const id = typeof a.id === "string" && a.id ? a.id : slugifyAreaId(label);
    if (!label || label.length > 40) errors[`${p}.label`] = "Name the print area (up to 40 characters).";
    if (!AREA_ID.test(id)) errors[`${p}.id`] = "Use lowercase letters, numbers and dashes.";
    else if (seen.has(id)) errors[`${p}.id`] = "Each print area needs a different name.";
    seen.add(id);

    const mockupUrl = typeof a.mockupUrl === "string" ? a.mockupUrl.trim() : "";
    if (!isSafeImageUrl(mockupUrl)) errors[`${p}.mockupUrl`] = "Use an https image URL.";

    const b = isObj(a.box) ? a.box : {};
    const box = { x: num(b.x), y: num(b.y), width: num(b.width), height: num(b.height) };
    if (
      !inRange(box.x, 0, 1) ||
      !inRange(box.y, 0, 1) ||
      !inRange(box.width, 0.02, 1) ||
      !inRange(box.height, 0.02, 1) ||
      box.x + box.width > 1.0001 ||
      box.y + box.height > 1.0001
    ) {
      errors[`${p}.box`] = "The print box must sit inside the mockup.";
    }

    const widthIn = num(a.widthIn);
    const heightIn = num(a.heightIn);
    if (!inRange(widthIn, 0.5, LIMITS.maxPrintIn) || !inRange(heightIn, 0.5, LIMITS.maxPrintIn)) {
      errors[`${p}.size`] = `Print size must be between 0.5 and ${LIMITS.maxPrintIn} inches.`;
    }
    const artworkUrl = typeof a.artworkUrl === "string" ? a.artworkUrl.trim() : "";
    if (!isSafeImageUrl(artworkUrl)) errors[`${p}.artworkUrl`] = "Use an https image URL.";
    const artworkFileId = typeof a.artworkFileId === "string" ? a.artworkFileId : "";
    const artworkSha256 = typeof a.artworkSha256 === "string" ? a.artworkSha256.toLowerCase() : "";
    if (artworkFileId || artworkSha256) {
      if (!FILE_ID.test(artworkFileId) || !SHA256.test(artworkSha256)) errors[`${p}.artworkFile`] = "Invalid Studio artwork reference.";
    }
    areas.push({
      id, label, mockupUrl, box, widthIn, heightIn,
      ...(artworkUrl ? { artworkUrl } : {}),
      ...(artworkFileId ? { artworkFileId, artworkSha256 } : {}),
    });
  });

  // Text rules
  const t = isObj(input.text) ? input.text : {};
  const fonts = (Array.isArray(t.fonts) ? t.fonts : []).filter(
    (f): f is string => typeof f === "string",
  );
  const uniqueFonts = [...new Set(fonts)];
  const colors = [...new Set((Array.isArray(t.colors) ? t.colors : []).map(normalizeHex))];
  const text: TextRules = {
    enabled: t.enabled === true,
    fonts: uniqueFonts,
    colors,
    allowCustomColor: t.allowCustomColor === true,
    minSizePt: num(t.minSizePt),
    maxSizePt: num(t.maxSizePt),
    maxLength: num(t.maxLength),
    maxLines: num(t.maxLines),
    maxLayersPerArea: num(t.maxLayersPerArea),
  };
  if (text.enabled) {
    const unknown = uniqueFonts.filter((f) => !FONT_FAMILIES.includes(f));
    if (uniqueFonts.length === 0) errors["text.fonts"] = "Pick at least one font.";
    else if (unknown.length) errors["text.fonts"] = `Unknown fonts: ${unknown.join(", ")}`;
    const bad = colors.filter((c) => !HEX.test(c));
    if (colors.length === 0 && !text.allowCustomColor) errors["text.colors"] = "Add at least one color.";
    else if (bad.length) errors["text.colors"] = `Use hex colors like #0B7A3E. Invalid: ${bad.join(", ")}`;
  }
  if (!isInt(text.minSizePt, LIMITS.minSizePt, LIMITS.maxSizePt) ||
      !isInt(text.maxSizePt, LIMITS.minSizePt, LIMITS.maxSizePt) ||
      text.minSizePt > text.maxSizePt) {
    errors["text.size"] = `Sizes must be whole numbers from ${LIMITS.minSizePt} to ${LIMITS.maxSizePt} pt, min ≤ max.`;
  }
  if (!isInt(text.maxLength, 1, LIMITS.maxTextLength)) {
    errors["text.maxLength"] = `Enter 1 to ${LIMITS.maxTextLength} characters.`;
  }
  if (!isInt(text.maxLines, 1, LIMITS.maxLines)) errors["text.maxLines"] = `Enter 1 to ${LIMITS.maxLines} lines.`;
  if (!isInt(text.maxLayersPerArea, 1, LIMITS.maxLayersPerArea)) {
    errors["text.maxLayersPerArea"] = `Enter 1 to ${LIMITS.maxLayersPerArea}.`;
  }

  // Image rules
  const im = isObj(input.images) ? input.images : {};
  const images: ImageRules = {
    enabled: im.enabled === true,
    maxFileMb: num(im.maxFileMb),
    minDpi: num(im.minDpi),
    maxLayersPerArea: num(im.maxLayersPerArea),
  };
  if (!inRange(images.maxFileMb, 1, LIMITS.maxFileMb)) {
    errors["images.maxFileMb"] = `Enter 1 to ${LIMITS.maxFileMb} MB.`;
  }
  if (!isInt(images.minDpi, 0, 600)) errors["images.minDpi"] = "Enter 0 to 600 DPI.";
  if (!isInt(images.maxLayersPerArea, 1, LIMITS.maxLayersPerArea)) {
    errors["images.maxLayersPerArea"] = `Enter 1 to ${LIMITS.maxLayersPerArea}.`;
  }

  const zones = parseZones(input.zones, areas, errors);
  if (zones.length && images.enabled) errors["images.enabled"] = "Turn off image uploads on products with personalization zones.";
  if (zones.length && text.enabled) errors["text.enabled"] = "Turn off free text on products with personalization zones.";
  if (!zones.length && !text.enabled && !images.enabled) errors.form = "Allow text, images, or both.";

  const dpi = num(input.dpi);
  if (!LIMITS.dpiOptions.includes(dpi)) errors.dpi = `Choose ${LIMITS.dpiOptions.join(", ")} DPI.`;

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      enabled: input.enabled === true,
      areas,
      text,
      images,
      dpi,
      requireDesign: input.requireDesign !== false,
      zones,
    },
  };
}

/** Reads a stored config, falling back to defaults for anything unreadable. */
export function readTemplateConfig(raw: string | null | undefined): TemplateConfig {
  try {
    const parsed = parseTemplateConfig(JSON.parse(raw ?? ""));
    if (parsed.ok) return parsed.value;
  } catch {
    // fall through
  }
  return { ...defaultTemplateConfig(), enabled: false };
}

function publicArea(area: PrintArea): PrintArea {
  const copy = { ...area };
  delete copy.artworkFileId;
  delete copy.artworkSha256;
  return copy;
}

/** The subset of the template the storefront needs (written to the product metafield). */
export function toStorefrontConfig(config: TemplateConfig) {
  return {
    v: 2,
    enabled: config.enabled,
    // Studio file references are for print only; the storefront previews artworkUrl.
    areas: config.areas.map(publicArea),
    text: config.text,
    images: {
      enabled: config.images.enabled,
      maxFileMb: config.images.maxFileMb,
      minDpi: config.images.minDpi,
      maxLayersPerArea: config.images.maxLayersPerArea,
      accept: ACCEPTED_IMAGE_TYPES,
    },
    dpi: config.dpi,
    requireDesign: config.requireDesign,
    zones: config.zones,
  };
}

// ---------------------------------------------------------------------------
// Design validation
// ---------------------------------------------------------------------------

export interface DesignCheckOptions {
  /** Looks up an upload owned by the same shop. Missing = not found. */
  uploads: Map<string, UploadInfo>;
}

export function parseDesign(
  template: TemplateConfig,
  input: unknown,
  { uploads }: DesignCheckOptions,
): Result<DesignDocument> {
  if (!template.enabled) {
    return { ok: false, errors: { form: "Customization is turned off for this product." } };
  }
  if (template.zones.length) return parseZoneDesign(template, input);
  if (!isObj(input) || !isObj(input.areas)) return { ok: false, errors: { form: "Invalid design." } };

  const errors: Errors = {};
  const out: DesignDocument = { version: 1, areas: {} };
  let layerCount = 0;
  const ids = new Set<string>();

  for (const [areaId, rawLayers] of Object.entries(input.areas)) {
    const area = template.areas.find((a) => a.id === areaId);
    if (!area) {
      errors[`areas.${areaId}`] = "Unknown print area.";
      continue;
    }
    if (!Array.isArray(rawLayers)) {
      errors[`areas.${areaId}`] = "Invalid layers.";
      continue;
    }
    const layers: Layer[] = [];
    let texts = 0;
    let imgs = 0;

    rawLayers.forEach((l, i) => {
      const p = `areas.${areaId}.${i}`;
      if (!isObj(l)) {
        errors[p] = "Invalid layer.";
        return;
      }
      const id = typeof l.id === "string" ? l.id : "";
      if (!LAYER_ID.test(id) || ids.has(id)) errors[`${p}.id`] = "Invalid layer id.";
      ids.add(id);
      const x = num(l.x);
      const y = num(l.y);
      const rotation = num(l.rotation ?? 0);
      if (!inRange(x, 0, 1) || !inRange(y, 0, 1)) errors[`${p}.position`] = "Keep the layer inside the print area.";
      if (!inRange(rotation, -180, 180)) errors[`${p}.rotation`] = "Rotation must be between -180 and 180.";

      if (l.type === "text") {
        texts++;
        const rules = template.text;
        if (!rules.enabled) {
          errors[p] = "Text isn't allowed on this product.";
          return;
        }
        const text = typeof l.text === "string" ? l.text.replace(/\r\n?/g, "\n").trim() : "";
        const lines = text.split("\n");
        if (!text) errors[`${p}.text`] = "Enter your text.";
        else if (charLength(text.replace(/\n/g, "")) > rules.maxLength) {
          errors[`${p}.text`] = `Keep it to ${rules.maxLength} characters or fewer.`;
        } else if (lines.length > rules.maxLines) {
          errors[`${p}.text`] = `Use at most ${rules.maxLines} line${rules.maxLines === 1 ? "" : "s"}.`;
        // eslint-disable-next-line no-control-regex
        } else if (/[\u0000-\u0009\u000B-\u001F\u007F]/.test(text)) {
          errors[`${p}.text`] = "Text contains characters that can't be printed.";
        }
        const font = typeof l.font === "string" ? l.font : "";
        if (!rules.fonts.includes(font)) errors[`${p}.font`] = "Choose one of the available fonts.";
        const color = normalizeHex(l.color);
        if (!(rules.colors.includes(color) || (rules.allowCustomColor && HEX.test(color)))) {
          errors[`${p}.color`] = "Choose one of the available colors.";
        }
        const sizePt = num(l.sizePt);
        if (!inRange(sizePt, rules.minSizePt, rules.maxSizePt)) {
          errors[`${p}.sizePt`] = `Size must be ${rules.minSizePt}–${rules.maxSizePt} pt.`;
        }
        const align = l.align === "left" || l.align === "right" ? l.align : "center";
        layers.push({ id, type: "text", text, font, color, sizePt, align, x, y, rotation });
      } else if (l.type === "image") {
        imgs++;
        const rules = template.images;
        if (!rules.enabled) {
          errors[p] = "Images aren't allowed on this product.";
          return;
        }
        const uploadId = typeof l.uploadId === "string" ? l.uploadId : "";
        const upload = UPLOAD_ID.test(uploadId) ? uploads.get(uploadId) : undefined;
        const width = num(l.width);
        if (!upload) errors[`${p}.uploadId`] = "This image is missing. Upload it again.";
        if (!inRange(width, 0.02, 1)) errors[`${p}.width`] = "Image size is out of range.";
        let crop: ImageCrop | undefined;
        if (l.crop !== undefined && l.crop !== null) {
          const c = isObj(l.crop) ? { x: num(l.crop.x), y: num(l.crop.y), width: num(l.crop.width), height: num(l.crop.height) } : null;
          const ok =
            c !== null &&
            inRange(c.width, MIN_CROP - 1e-9, 1) && inRange(c.height, MIN_CROP - 1e-9, 1) &&
            inRange(c.x, 0, 1) && inRange(c.y, 0, 1) &&
            c.x + c.width <= 1 + 1e-6 && c.y + c.height <= 1 + 1e-6;
          if (!ok) errors[`${p}.crop`] = "The image crop is out of range.";
          else if (!(c.x === 0 && c.y === 0 && c.width === 1 && c.height === 1)) crop = c;
        }
        const visible = crop ? crop.width : 1;
        if (upload && inRange(width, 0.02, 1) && rules.minDpi > 0) {
          const dpi = (upload.width * visible) / (width * area.widthIn);
          if (dpi < rules.minDpi) {
            errors[`${p}.width`] =
              `This image is too small to print sharply at this size. Make it smaller or upload a larger image.`;
          }
        }
        layers.push(crop ? { id, type: "image", uploadId, x, y, width, rotation, crop } : { id, type: "image", uploadId, x, y, width, rotation });
      } else {
        errors[p] = "Unknown layer type.";
      }
    });

    if (texts > template.text.maxLayersPerArea) {
      errors[`areas.${areaId}.text`] = `Use at most ${template.text.maxLayersPerArea} text layers on ${area.label}.`;
    }
    if (imgs > template.images.maxLayersPerArea) {
      errors[`areas.${areaId}.images`] = `Use at most ${template.images.maxLayersPerArea} images on ${area.label}.`;
    }
    if (layers.length) out.areas[areaId] = layers;
    layerCount += layers.length;
  }

  if (template.requireDesign && layerCount === 0 && Object.keys(errors).length === 0) {
    errors.form = "Add text or an image to your design.";
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: out };
}

/** Locked products: the design is rebuilt from field values, never from client layers. */
function parseZoneDesign(template: TemplateConfig, input: unknown): Result<DesignDocument> {
  const fields = isObj(input) && isObj(input.fields) ? input.fields : {};
  const built = buildZoneDesign(template.zones, template.areas, fields);
  if (!built.ok) return built;
  const filled = Object.keys(built.value.fields).length;
  if (template.requireDesign && filled === 0) {
    return { ok: false, errors: { form: "Fill in your personalization." } };
  }
  return { ok: true, value: { version: 1, areas: built.value.areas, fields: built.value.fields } };
}

/** Upload ids referenced by a design. */
export function uploadIdsOf(design: { areas: Record<string, unknown> }): string[] {
  const ids = new Set<string>();
  // Untrusted input: a zone-only design may send fields and no areas.
  for (const layers of Object.values(isObj(design.areas) ? design.areas : {})) {
    if (!Array.isArray(layers)) continue;
    for (const l of layers) {
      if (isObj(l) && l.type === "image" && typeof l.uploadId === "string") ids.add(l.uploadId);
    }
  }
  return [...ids];
}

/** Short human summary used in cart line properties, e.g. "Front: “Team 2026”, 1 image". */
export function summarizeDesign(template: TemplateConfig, design: DesignDocument): string {
  if (template.zones.length) {
    return template.zones
      .filter((z) => design.fields?.[z.id])
      .map((z) => `${z.label}: “${design.fields![z.id]}”`)
      .join(" · ")
      .slice(0, 250);
  }
  const parts: string[] = [];
  for (const area of template.areas) {
    const layers = design.areas[area.id];
    if (!layers?.length) continue;
    const texts = layers.filter((l): l is TextLayer => l.type === "text").map((l) => `“${l.text.replace(/\n/g, " ")}”`);
    const imgs = layers.filter((l) => l.type === "image").length;
    const bits = [...texts];
    if (imgs) bits.push(`${imgs} image${imgs === 1 ? "" : "s"}`);
    parts.push(`${area.label}: ${bits.join(", ")}`);
  }
  return parts.join(" · ").slice(0, 250);
}
