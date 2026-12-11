import { createRequire } from "node:module";
import { FONT_CATALOG, fontByFamily, type FontDefinition } from "../customizer/fonts";

const require = createRequire(import.meta.url);

const FILES: Record<string, string> = {
  inter: "@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf",
  montserrat: "@expo-google-fonts/montserrat/400Regular/Montserrat_400Regular.ttf",
  oswald: "@expo-google-fonts/oswald/400Regular/Oswald_400Regular.ttf",
  "bebas-neue": "@expo-google-fonts/bebas-neue/400Regular/BebasNeue_400Regular.ttf",
  "roboto-slab": "@expo-google-fonts/roboto-slab/400Regular/RobotoSlab_400Regular.ttf",
  "playfair-display": "@expo-google-fonts/playfair-display/400Regular/PlayfairDisplay_400Regular.ttf",
  pacifico: "@expo-google-fonts/pacifico/400Regular/Pacifico_400Regular.ttf",
  "permanent-marker": "@expo-google-fonts/permanent-marker/400Regular/PermanentMarker_400Regular.ttf",
};

export function fontFilePath(font: FontDefinition): string {
  const spec = FILES[font.id];
  if (!spec) throw new Error(`No font file for ${font.family}`);
  return require.resolve(spec);
}

export function allFontFiles(): string[] {
  return FONT_CATALOG.map(fontFilePath);
}

export function fontFileForFamily(family: string): string | null {
  const font = fontByFamily(family);
  return font ? fontFilePath(font) : null;
}
