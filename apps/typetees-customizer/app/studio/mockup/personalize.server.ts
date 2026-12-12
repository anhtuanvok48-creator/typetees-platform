// Draws sample personalization onto print masters for mockups, with the exact
// renderer that makes production print files (renderAreaPng), so a mockup
// shows what would print. The result is a mockup input only: it is never
// stored as a print file, and the approved masters are only read.

import sharp from "sharp";
import { buildZoneDesign } from "../../customizer/zones";
import type { PersonalizationZone, PrintArea } from "../../customizer/schema";
import { renderAreaPng } from "../../services/print.server";

export class SampleInputError extends Error {
  constructor(readonly errors: Record<string, string>) {
    super(`Sample personalization rejected: ${JSON.stringify(errors)}`);
    this.name = "SampleInputError";
  }
}

/** Validates sample inputs against the zones (same rules as a customer save). */
export function sampleLayers(zones: PersonalizationZone[], areas: PrintArea[], sample: Record<string, string>) {
  const built = buildZoneDesign(zones, areas, sample);
  if (!built.ok) throw new SampleInputError(built.errors);
  return built.value;
}

export async function personalizeMasters(input: {
  areas: PrintArea[];
  zones: PersonalizationZone[];
  dpi: number;
  masters: Record<string, Buffer>;
  sample: Record<string, string>;
}): Promise<Record<string, Buffer>> {
  const design = sampleLayers(input.zones, input.areas, input.sample);
  const out: Record<string, Buffer> = { ...input.masters };
  for (const area of input.areas) {
    const layers = design.areas[area.id];
    const master = input.masters[area.id];
    if (!layers?.length || !master) continue;
    const meta = await sharp(master).metadata();
    const artwork = { bytes: master, mimeType: `image/${meta.format === "jpeg" ? "jpeg" : "png"}`, width: meta.width ?? 0, height: meta.height ?? 0 };
    out[area.id] = (await renderAreaPng(area, layers, input.dpi, new Map(), artwork)).png;
  }
  return out;
}
