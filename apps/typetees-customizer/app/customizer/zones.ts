// Personalization zones: products with locked artwork where customers may only
// fill one or two predefined text slots (a name, initials, a slogan from a
// list). Each zone fixes the font, color, position and size range; the text is
// shrunk to fit its box. Free layers and image uploads are off in this mode.
//
// Pure: shared by the admin, the app proxy, the print renderer and the
// storefront bundle, so the preview and the print file are built identically.

import type { Align, Box, PrintArea, TextLayer } from "./schema";
import { FONT_FAMILIES } from "./fonts";
import { FONT_METRICS } from "./font-metrics";

export type ZoneKind = "text" | "choice";

export interface PersonalizationZone {
  /** Stable id, e.g. "nickname". Lowercase letters, digits and dashes. */
  id: string;
  /** Print area the zone sits on. */
  areaId: string;
  /** Customer-facing field label, e.g. "Your nickname". */
  label: string;
  /** "text": free text within the rules. "choice": one of `options`. */
  kind: ZoneKind;
  /** Allowed values for a choice zone (predefined slogans). */
  options: string[];
  placeholder: string;
  /** Printed when the customer leaves an optional zone empty (may be ""). */
  defaultValue: string;
  required: boolean;
  maxLength: number;
  /** Convert input to capitals (and validate after converting). */
  uppercase: boolean;
  font: string;
  color: string;
  /** Where the text sits, in fractions (0..1) of the print area. */
  box: Box;
  /** Largest and smallest type size; text shrinks between them to fit the box. */
  maxSizePt: number;
  minSizePt: number;
  align: Align;
  rotation: number;
}

export const ZONE_LIMITS = {
  maxZones: 2,
  maxOptions: 12,
  maxLength: 24,
  maxOptionLength: 40,
};

/**
 * Characters every zone font can print. Printable ASCII letters, digits,
 * space and a little punctuation: no emoji or symbols that would fall back to
 * a different font in print.
 */
export const ZONE_TEXT = /^[A-Za-z0-9 .,'!?&#+\-]*$/;

const ZONE_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
const HEX = /^#[0-9A-F]{6}$/;

type Errors = Record<string, string>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Trims, collapses inner spaces and applies the zone's case rule. */
export function normalizeZoneText(zone: Pick<PersonalizationZone, "uppercase">, raw: unknown): string {
  const s = str(raw).replace(/\s+/g, " ").trim();
  return zone.uppercase ? s.toUpperCase() : s;
}

/** Width of a single line in em, from the font's real advance widths. */
export function textWidthEm(font: string, text: string): number {
  const m = FONT_METRICS[font];
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const adv = m && cp >= 32 && cp <= 126 ? m.widths[cp - 32] : 1000;
    w += adv;
  }
  return w / 1000;
}

/** Physical box size of a zone in points. */
export function zoneBoxPt(zone: Pick<PersonalizationZone, "box">, area: Pick<PrintArea, "widthIn" | "heightIn">) {
  return { width: zone.box.width * area.widthIn * 72, height: zone.box.height * area.heightIn * 72 };
}

// Type height budget: the line (ascenders to descenders) must fit the box.
const HEIGHT_FACTOR = 1.15;

/**
 * Largest size (≤ maxSizePt) at which `text` fits the zone box, rounded down
 * to 0.1 pt. Returns 0 when it would need to go below minSizePt.
 */
export function fitSizePt(zone: PersonalizationZone, text: string, area: Pick<PrintArea, "widthIn" | "heightIn">): number {
  const box = zoneBoxPt(zone, area);
  const em = textWidthEm(zone.font, text);
  const byWidth = em > 0 ? box.width / em : Infinity;
  const byHeight = box.height / HEIGHT_FACTOR;
  const size = Math.floor(Math.min(zone.maxSizePt, byWidth, byHeight) * 10) / 10;
  return size + 1e-9 >= zone.minSizePt ? size : 0;
}

/** The text layer a zone prints for a value. */
export function zoneLayer(zone: PersonalizationZone, text: string, area: PrintArea, sizePt: number): TextLayer {
  const x = zone.align === "left" ? zone.box.x : zone.align === "right" ? zone.box.x + zone.box.width : zone.box.x + zone.box.width / 2;
  return {
    id: `zone-${zone.id}`,
    type: "text",
    text,
    font: zone.font,
    color: zone.color,
    sizePt,
    align: zone.align,
    x,
    y: zone.box.y + zone.box.height / 2,
    rotation: zone.rotation,
  };
}

/** Checks one value against a zone. Returns an error message or null. */
export function checkZoneValue(zone: PersonalizationZone, value: string, area: PrintArea): string | null {
  if (!value) return zone.required ? `Enter ${zone.label.toLowerCase()}.` : null;
  if (zone.kind === "choice") {
    return zone.options.includes(value) ? null : "Choose one of the available options.";
  }
  if ([...value].length > zone.maxLength) return `Keep it to ${zone.maxLength} characters or fewer.`;
  if (!ZONE_TEXT.test(value)) return "Use letters, numbers, spaces and . , ' ! ? & # + - only.";
  if (fitSizePt(zone, value, area) === 0) return "That's too long to fit. Try a shorter version.";
  return null;
}

export interface ZoneDesign {
  areas: Record<string, TextLayer[]>;
  fields: Record<string, string>;
}

/**
 * Builds the printed layers from customer field values. Unknown fields are
 * ignored; positions, fonts and colors always come from the template.
 */
export function buildZoneDesign(
  zones: PersonalizationZone[],
  areas: PrintArea[],
  input: unknown,
): { ok: true; value: ZoneDesign } | { ok: false; errors: Errors } {
  const raw = isObj(input) ? input : {};
  const errors: Errors = {};
  const out: ZoneDesign = { areas: {}, fields: {} };
  for (const zone of zones) {
    const area = areas.find((a) => a.id === zone.areaId);
    if (!area) continue;
    const value = zone.kind === "choice" ? str(raw[zone.id]).trim() : normalizeZoneText(zone, raw[zone.id]);
    const problem = checkZoneValue(zone, value, area);
    if (problem) {
      errors[`fields.${zone.id}`] = problem;
      continue;
    }
    if (value) out.fields[zone.id] = value;
    const printed = value || normalizeZoneText(zone, zone.defaultValue);
    if (!printed) continue;
    const size = fitSizePt(zone, printed, area) || zone.minSizePt;
    (out.areas[area.id] ??= []).push(zoneLayer(zone, printed, area, size));
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: out };
}

/** Validates the zones of a template. Adds messages to `errors` under zones.N. */
export function parseZones(input: unknown, areas: PrintArea[], errors: Errors): PersonalizationZone[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    errors.zones = "Invalid personalization zones.";
    return [];
  }
  if (input.length > ZONE_LIMITS.maxZones) errors.zones = `Use at most ${ZONE_LIMITS.maxZones} personalization zones.`;
  const seen = new Set<string>();
  const zones: PersonalizationZone[] = [];
  input.slice(0, ZONE_LIMITS.maxZones).forEach((z, i) => {
    const p = `zones.${i}`;
    if (!isObj(z)) {
      errors[p] = "Invalid zone.";
      return;
    }
    const id = str(z.id).trim();
    if (!ZONE_ID.test(id)) errors[`${p}.id`] = "Use lowercase letters, numbers and dashes.";
    else if (seen.has(id)) errors[`${p}.id`] = "Each zone needs a different id.";
    seen.add(id);

    const areaId = str(z.areaId);
    const area = areas.find((a) => a.id === areaId);
    if (!area) errors[`${p}.areaId`] = "Pick one of this product's print areas.";

    const label = str(z.label).trim();
    if (!label || label.length > 40) errors[`${p}.label`] = "Name the field (up to 40 characters).";

    const kind: ZoneKind = z.kind === "choice" ? "choice" : "text";
    const uppercase = z.uppercase === true;
    const options = (Array.isArray(z.options) ? z.options : [])
      .map((o) => normalizeZoneText({ uppercase }, o))
      .filter(Boolean);
    const uniqueOptions = [...new Set(options)];
    if (kind === "choice") {
      if (uniqueOptions.length < 2 || uniqueOptions.length > ZONE_LIMITS.maxOptions) {
        errors[`${p}.options`] = `Offer 2 to ${ZONE_LIMITS.maxOptions} options.`;
      } else if (uniqueOptions.some((o) => o.length > ZONE_LIMITS.maxOptionLength || !ZONE_TEXT.test(o))) {
        errors[`${p}.options`] = "Options use letters, numbers and simple punctuation, up to 40 characters.";
      }
    }

    const maxLength = kind === "choice" ? Math.max(0, ...uniqueOptions.map((o) => o.length)) : num(z.maxLength);
    if (kind === "text" && !(Number.isInteger(maxLength) && maxLength >= 1 && maxLength <= ZONE_LIMITS.maxLength)) {
      errors[`${p}.maxLength`] = `Allow 1 to ${ZONE_LIMITS.maxLength} characters.`;
    }

    const font = str(z.font);
    if (!FONT_FAMILIES.includes(font)) errors[`${p}.font`] = "Pick one of the available fonts.";
    const color = str(z.color).trim().toUpperCase();
    if (!HEX.test(color)) errors[`${p}.color`] = "Use a hex color like #2457E6.";

    const b = isObj(z.box) ? z.box : {};
    const box = { x: num(b.x), y: num(b.y), width: num(b.width), height: num(b.height) };
    const okBox =
      [box.x, box.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
      [box.width, box.height].every((v) => Number.isFinite(v) && v >= 0.01 && v <= 1) &&
      box.x + box.width <= 1.0001 &&
      box.y + box.height <= 1.0001;
    if (!okBox) errors[`${p}.box`] = "The zone must sit inside its print area.";

    const maxSizePt = num(z.maxSizePt);
    const minSizePt = num(z.minSizePt);
    if (!(Number.isFinite(minSizePt) && Number.isFinite(maxSizePt) && minSizePt >= 4 && maxSizePt <= 400 && minSizePt <= maxSizePt)) {
      errors[`${p}.size`] = "Sizes must be 4 to 400 pt, min ≤ max.";
    }
    const align: Align = z.align === "left" || z.align === "right" ? z.align : "center";
    const rotation = num(z.rotation ?? 0);
    if (!(Number.isFinite(rotation) && rotation >= -180 && rotation <= 180)) errors[`${p}.rotation`] = "Rotation must be between -180 and 180.";

    const zone: PersonalizationZone = {
      id,
      areaId,
      label,
      kind,
      options: kind === "choice" ? uniqueOptions : [],
      placeholder: str(z.placeholder).trim().slice(0, 60),
      defaultValue: "",
      required: z.required === true,
      maxLength,
      uppercase,
      font,
      color,
      box,
      maxSizePt,
      minSizePt,
      align,
      rotation,
    };
    const def = kind === "choice" ? normalizeZoneText({ uppercase }, z.defaultValue) : normalizeZoneText(zone, z.defaultValue);
    zone.defaultValue = def;
    if (def && area && okBox && FONT_FAMILIES.includes(font) && !errors[`${p}.size`]) {
      const problem = checkZoneValue({ ...zone, required: false }, def, area);
      if (problem) errors[`${p}.defaultValue`] = `Default text: ${problem}`;
    }
    zones.push(zone);
  });
  return zones;
}
