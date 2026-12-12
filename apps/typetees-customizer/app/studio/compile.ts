// Typetees Studio: compile an approved artwork version into the customizer's
// TemplateConfig. Pure (no database): the caller loads the rows.
//
// One print area per production template of the artwork's product base:
//   - print size from the verified mm spec, DPI from the production template;
//   - the area's master layer becomes the printed artwork (artworkFileId +
//     artworkSha256, read from private storage at print time);
//   - personalization zones come from the customization profile.
// Storefront-only settings (mockup photo, print box on the photo, preview
// artworkUrl) and the free text/image rules are kept from the current config.

import { defaultTemplateConfig, parseTemplateConfig, type PersonalizationZone, type PrintArea, type TemplateConfig } from "../customizer/schema";

export interface CompileProductionTemplate {
  areaKey: string;
  label: string;
  widthMm: { toString(): string } | number | string;
  heightMm: { toString(): string } | number | string;
  dpi: number;
  sortOrder: number;
}

export interface CompileLayer {
  areaKey: string;
  key: string;
  role: string;
  fileId: string;
  file: { id: string; sha256: string; kind: string; shop: string };
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  blendMode: string;
}

export interface CompileZone {
  key: string;
  areaKey: string;
  sortOrder: number;
  definition: unknown;
}

export interface CompileInput {
  shop: string;
  productionTemplates: CompileProductionTemplate[];
  layers: CompileLayer[];
  profile: { requireDesign: boolean; zones: CompileZone[] } | null;
  /** The template's current config; omitted for a new template. */
  current?: TemplateConfig | null;
}

export class StudioCompileError extends Error {
  constructor(readonly problems: string[]) {
    super(`Cannot compile artwork version: ${problems.join(" ")}`);
    this.name = "StudioCompileError";
  }
}

const MM_PER_IN = 25.4;
const DEFAULT_BOX = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };

/** Whether a layer is placed exactly as the full print area (no transform). */
function isFullBleed(l: CompileLayer) {
  return l.x === 0.5 && l.y === 0.5 && l.scale === 1 && l.rotation === 0 && l.opacity === 1 && l.blendMode === "normal";
}

export function compileTemplateConfig(input: CompileInput): TemplateConfig {
  const problems: string[] = [];
  const base = input.current ?? { ...defaultTemplateConfig(), areas: [] };
  const templates = [...input.productionTemplates].sort((a, b) => a.sortOrder - b.sortOrder || a.areaKey.localeCompare(b.areaKey));
  if (templates.length === 0) problems.push("The product base has no production templates.");

  const dpis = [...new Set(templates.map((t) => t.dpi))];
  if (dpis.length > 1) problems.push(`All print areas must share one DPI (found ${dpis.join(", ")}).`);
  const areaKeys = new Set(templates.map((t) => t.areaKey));

  for (const l of input.layers) {
    if (!areaKeys.has(l.areaKey)) problems.push(`Layer "${l.key}" is on area "${l.areaKey}", which the product base doesn't have.`);
    if (l.file.shop !== input.shop) problems.push(`Layer "${l.key}" uses a file from another shop.`);
  }

  const areas: PrintArea[] = templates.map((t) => {
    const previous = base.areas.find((a) => a.id === t.areaKey);
    const layers = input.layers.filter((l) => l.areaKey === t.areaKey && l.role !== "original" && l.role !== "preview");
    let artwork: Pick<PrintArea, "artworkFileId" | "artworkSha256"> = {};
    if (layers.length > 1 || layers.some((l) => l.role !== "master" || !isFullBleed(l))) {
      problems.push(`Area "${t.areaKey}": only one full-bleed master layer per area is supported for printing so far.`);
    } else if (layers.length === 1) {
      const m = layers[0];
      if (m.file.kind !== "studio_artwork") problems.push(`Layer "${m.key}" must be a studio_artwork file.`);
      artwork = { artworkFileId: m.file.id, artworkSha256: m.file.sha256 };
    }
    return {
      id: t.areaKey,
      label: t.label,
      mockupUrl: previous?.mockupUrl ?? "",
      box: previous?.box ?? DEFAULT_BOX,
      widthIn: round4(Number(t.widthMm.toString()) / MM_PER_IN),
      heightIn: round4(Number(t.heightMm.toString()) / MM_PER_IN),
      ...(previous?.artworkUrl ? { artworkUrl: previous.artworkUrl } : {}),
      ...artwork,
    };
  });

  let zones: PersonalizationZone[] = [];
  let text = base.text;
  let images = base.images;
  let requireDesign = base.requireDesign;
  if (input.profile) {
    const sorted = [...input.profile.zones].sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key));
    zones = sorted.map((z) => {
      const def = z.definition as PersonalizationZone;
      if (def?.id !== z.key || def?.areaId !== z.areaKey) problems.push(`Zone "${z.key}" doesn't match its definition (id/area).`);
      if (!areaKeys.has(z.areaKey)) problems.push(`Zone "${z.key}" is on area "${z.areaKey}", which the product base doesn't have.`);
      return def;
    });
    requireDesign = input.profile.requireDesign;
    // Zone products take no free text or uploads (the customizer's own rule).
    if (zones.length) {
      text = { ...text, enabled: false };
      images = { ...images, enabled: false };
    }
  }

  if (problems.length) throw new StudioCompileError(problems);

  const candidate: TemplateConfig = { ...base, areas, text, images, zones, requireDesign, dpi: dpis[0] };
  const parsed = parseTemplateConfig(candidate);
  if (!parsed.ok) throw new StudioCompileError(Object.entries(parsed.errors).map(([k, v]) => `${k}: ${v}`));
  return parsed.value;
}

function round4(n: number) {
  return Math.round(n * 10_000) / 10_000;
}
