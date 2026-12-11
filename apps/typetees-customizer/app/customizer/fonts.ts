// Fonts customers can use. The same TTF files drive the storefront preview
// (served through the app proxy) and print rendering, so what customers see is
// what gets printed. All fonts are SIL Open Font License.

export interface FontDefinition {
  family: string;
  /** URL-safe id used in /fonts/:id.ttf */
  id: string;
  category: "sans" | "serif" | "display" | "script" | "handwriting";
}

export const FONT_CATALOG: readonly FontDefinition[] = [
  { family: "Inter", id: "inter", category: "sans" },
  { family: "Montserrat", id: "montserrat", category: "sans" },
  { family: "Oswald", id: "oswald", category: "sans" },
  { family: "Bebas Neue", id: "bebas-neue", category: "display" },
  { family: "Roboto Slab", id: "roboto-slab", category: "serif" },
  { family: "Playfair Display", id: "playfair-display", category: "serif" },
  { family: "Pacifico", id: "pacifico", category: "script" },
  { family: "Permanent Marker", id: "permanent-marker", category: "handwriting" },
] as const;

export const FONT_FAMILIES = FONT_CATALOG.map((f) => f.family);

export function fontByFamily(family: string): FontDefinition | undefined {
  return FONT_CATALOG.find((f) => f.family === family);
}

export function fontById(id: string): FontDefinition | undefined {
  return FONT_CATALOG.find((f) => f.id === id);
}
