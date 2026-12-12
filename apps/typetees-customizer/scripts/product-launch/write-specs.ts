/**
 * Writes docs/product-launch/design/<n>-<key>/SPEC.md for each launch product:
 * concept brief, artwork spec, personalization zones, production file
 * requirements and status. Reads catalog.ts and the manifest from artwork:build.
 *
 *   npm run artwork:specs
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PRODUCTS, mmToIn, type LaunchProduct } from "./catalog";

const ROOT = path.resolve(process.cwd(), "../..");
const OUT = path.join(ROOT, "docs/product-launch/design");
const manifest = JSON.parse(readFileSync(path.join(OUT, "manifest.json"), "utf8")) as {
  products: Record<string, { dir: string; areas: Record<string, { file: string; width: number; height: number; dpi: number; sha256: string; bytes: number }>; previews: string[]; mockup: string }>;
};

const BRIEFS: Record<string, { idea: string; audience: string; look: string; pieces: string[] }> = {
  stickers: {
    idea: "A club you join by sticking it on your board. Six stickers read as one membership kit: the crest, the nameplate, the mascot wheel, a bolt, a slogan card and a to-do ticket.",
    audience: "Teen and young adult skaters, and people who decorate laptops and bottles. Gift buyers who want something small with a name on it.",
    look: "Flat shapes, thick near-black outlines, cobalt and electric lime on white die-cut borders. Hand-set headline type (BM Daniel) with slight rotation so the sheet feels collected, not templated.",
    pieces: [
      "Skate Club crest: round badge with arc lettering and a lime deck with wheels (fixed)",
      "This board belongs to: lime nameplate, the only personalized sticker (nickname in Permanent Marker)",
      "Lil' Wheel: smiling wheel mascot with speed lines and a sparkle (fixed)",
      "Send It bolt: lime lightning bolt with slanted lettering (fixed)",
      "Grip it & rip it: tilted cobalt slogan card with a lime swoosh (fixed)",
      "Today's plan: ticket with BAIL. / REPEAT. / LAND! checklist (fixed)",
    ],
  },
  hawaiian: {
    idea: "The resort shirt after the sun goes down: split leaves, hibiscus and palms under a crescent moon, with a small OPEN LATE tag hidden in the repeat. A chest badge reads TROPICAL AFTER HOURS and carries the owner's initials.",
    audience: "Adults 22-45 buying for vacations, bachelor and bachelorette trips, summer parties and as a personalized gift.",
    look: "Near-black night ground with cobalt leaves and palms, electric lime hibiscus and white moons and sparkles. A seamless 240 mm repeat sized so motifs read at arm's length; no grid feel.",
    pieces: [
      "Seamless pattern tile (240 mm, delivered as a 4252 px tile and applied to all five panels)",
      "Chest badge on the wearer's left chest with TROPICAL / AFTER HOURS and an initials slot in Pacifico, lime",
    ],
  },
  mug: {
    idea: "A membership card for your morning. One side has the Daily Mood Club masthead and a MEH / OK / ICONIC mood meter; the other side is a cobalt card where the customer picks today's mood and adds their name.",
    audience: "Office and work-from-home coffee drinkers, gift buyers for coworkers, teachers and friends.",
    look: "White wrap with cobalt display type (BM Daniel), lime sparkles and a cobalt card with a dashed stitch line. Reads well on both the Black and Navy two-tone mugs.",
    pieces: [
      "Left panel: DAILY / MOOD / CLUB masthead with sparkles and a mood meter (fixed)",
      "Right panel: TODAY'S MOOD slot (choice of six slogans) and MEMBER name plate",
    ],
  },
  tumbler: {
    idea: "Stay Hydrated Club gives water a mascot. Drip, a smiling droplet, sits on a cobalt wrap with a refill tracker and a member badge that prints the owner's name.",
    audience: "Gym-goers, students and office workers who carry a tumbler daily; personalized gifts.",
    look: "Cobalt full wrap with white wave bands, a vertical masthead, lime accents and a near-black outline mascot.",
    pieces: [
      "Waves and vertical STAY HYDRATED CLUB masthead (fixed)",
      "Drip mascot and a refill tracker (fixed)",
      "Member badge with the name in Bebas Neue, white",
    ],
  },
  phone: {
    idea: "An 8-bit level on the back of your phone: clouds, coins, a heart and a game pad around a pixel PLAY title, with a PLAYER 1 plate that carries the owner's name.",
    audience: "Gamers and fans of retro pixel art, teens and young adults; personalized gifts.",
    look: "Cobalt background, lime and white pixel sprites built on a strict pixel grid, near-black plate. The top-left 45 x 45 mm stays clear for the camera.",
    pieces: ["Pixel scene: cloud, coins, heart, game pad, PLAY title, PIXEL PLAYGROUND, PRESS START (fixed)", "PLAYER 1 plate with the name in Bebas Neue, white"],
  },
  airpods: {
    idea: "Bloop, a tiny lime cloud with a smile, is the sidekick that rides along with your AirPods. Initials sit under the TINY SIDEKICK line.",
    audience: "AirPods 1st/2nd generation owners, gift buyers looking for a small personalized add-on.",
    look: "A cobalt rounded tile with a lime cloud, white sparkles and a white type line, simple enough to stay crisp at 35 mm.",
    pieces: ["Bloop cloud with sparkles and TINY SIDEKICK (fixed)", "Initials line in Bebas Neue, white"],
  },
};

const money = (n: number) => `$${n.toFixed(2)}`;
const ship = (c: number | [number, number]) => (Array.isArray(c) ? `${money(c[0])} to ${money(c[1])}` : money(c));
const r1 = (n: number) => Math.round(n * 10) / 10;

function spec(p: LaunchProduct) {
  const m = manifest.products[p.key];
  const b = BRIEFS[p.key];
  const L: string[] = [];
  L.push(`# ${p.title}: design spec`, "");
  L.push(`Collection: **${p.collection}**. Status: **${p.status === "provisional" ? "PROVISIONAL" : "READY FOR REVIEW"}** (see Open points). Generated from \`scripts/product-launch/catalog.ts\` and \`art.ts\`; rebuild with \`npm run artwork:build\` then \`npm run artwork:specs\` in \`apps/typetees-customizer\`.`, "");
  L.push("## Concept brief", "", b.idea, "", `**Audience.** ${b.audience}`, "", `**Look.** ${b.look}`, "", "**What is on the product**", "", ...b.pieces.map((x) => `- ${x}`), "");
  L.push("Brand palette: Cobalt #2457E6, White #FFFFFF, Near Black #111318, Electric Lime #C8F169 (plus a deeper cobalt #1A3FB0 for shading). Display type BM Daniel Bold (family name `BM DANIEL` in the TTF). All artwork is original and drawn in code (SVG); no stock or AI imagery.", "");

  L.push("## Supplier product", "");
  L.push(`| Field | Value | Label |`, `|---|---|---|`);
  L.push(`| Product | [${p.supplier.name.replace(/\|/g, "\\|")}](${p.supplier.url}) | VERIFIED |`);
  L.push(`| PrintDoors id / code | ${p.supplier.productId} / ${p.supplier.code} | VERIFIED |`);
  L.push(`| Print method | ${p.supplier.method} | VERIFIED |`);
  L.push(`| Ships from | ${p.supplier.origin} | VERIFIED |`);
  L.push(`| US shipping | ${p.supplier.shipping.method}, ${ship(p.supplier.shipping.cost)}, ${p.supplier.shipping.days} | VERIFIED (calculator API, 2026-12-12) |`);
  L.push("");
  L.push(`| Shopify option (${p.optionName}) | PrintDoors size_id / color_id | Variant code | Cost 1-9 pcs | Weight |`, `|---|---|---|---|---|`);
  for (const v of p.variants) L.push(`| ${v.options.join(" / ")} | ${v.sizeId} / ${v.colorId} | ${v.skuCode} | ${money(v.cost)} | ${v.weightG} g |`);
  L.push("");

  L.push("## Artwork spec", "");
  L.push(`| Area | PrintDoors view | Size (mm) | Size (in) | Production file | Pixels | DPI |`, `|---|---|---|---|---|---|---|`);
  for (const a of p.areas) {
    const f = m.areas[a.id];
    L.push(`| ${a.label} (\`${a.id}\`) | ${a.viewId} | ${r1(a.mm.w)} x ${r1(a.mm.h)} | ${mmToIn(a.mm.w).toFixed(2)} x ${mmToIn(a.mm.h).toFixed(2)} | [${f.file}](${f.file}) | ${f.width} x ${f.height} | ${f.dpi} |`);
  }
  L.push("");
  L.push("- Files are sRGB PNG with the DPI written to the file. PrintDoors' print guide asks for JPG/PNG at 150 dpi or more in sRGB (VERIFIED).");
  L.push("- Vector sources are in `source/` (fonts referenced by name, not embedded). The PNGs are the masters to upload.");
  if (p.key === "hawaiian") L.push("- `production/pattern-tile-4252.png` is the seamless repeat at PrintDoors' suggested 4252 x 4252 px, for use in the PrintDoors designer if per-panel files are not accepted.");
  L.push("");

  L.push("## Personalization zones", "");
  L.push("Artwork is locked. Customers can only fill the zones below; free text, extra layers and image uploads are off.", "");
  L.push(`| Zone | Area | Type | Rules | Font / color | Box (mm, from top-left) | Size |`, `|---|---|---|---|---|---|---|`);
  for (const z of p.zones) {
    const area = p.areas.find((a) => a.id === z.areaId)!;
    const bx = `${r1(z.box.x * area.mm.w)}, ${r1(z.box.y * area.mm.h)}, ${r1(z.box.width * area.mm.w)} x ${r1(z.box.height * area.mm.h)}`;
    const rules =
      z.kind === "choice"
        ? `One of: ${z.options.map((o) => `“${o}”`).join(", ")}. ${z.required ? "Required" : `Optional, default “${z.defaultValue}”`}`
        : `${z.required ? "Required" : "Optional"}, up to ${z.maxLength} characters, ${z.uppercase ? "printed in capitals, " : ""}letters, digits, spaces and . , ' ! ? & # + -`;
    L.push(`| ${z.label} (\`${z.id}\`) | ${area.label} | ${z.kind} | ${rules} | ${z.font}, ${z.color} | ${bx} | ${z.minSizePt}-${z.maxSizePt} pt, shrinks to fit |`);
  }
  L.push("");
  L.push("Text is centered in its box and shrinks to fit using the font's real character widths; anything that would print below the minimum size is rejected at add-to-cart. The server rebuilds the printed text from the field values, so a tampered request cannot add other content.", "");
  L.push(`Previews with sample values: ${m.previews.map((x) => `[${x}](${x})`).join(", ")}. Blank stage image for the customizer: [${m.mockup}](${m.mockup}).`, "");

  L.push("## Production file requirements", "");
  L.push("Per order, the customizer's render job writes one print PNG per personalized area at the template DPI: the locked master artwork from this folder with the customer's text drawn on top, same pixel size as the master. Areas without a zone print the master file unchanged.", "");
  L.push("Files sent to PrintDoors for an order:", "");
  for (const a of p.areas) {
    const personalized = p.zones.some((z) => z.areaId === a.id);
    L.push(`- View ${a.viewId} (${a.label}): ${personalized ? "order print file from the render job (personalized)" : `\`${m.areas[a.id].file}\` (static master)`}`);
  }
  L.push("");

  L.push("## Open points", "");
  for (const n of p.notes) L.push(`- ${n}`);
  L.push("- Official downloadable design templates: NOT AVAILABLE. PrintDoors' print guide states they no longer provide templates for designing off-platform; the in-browser designer needs a PrintDoors account (BLOCKED). Print-area sizes here come from the public product data (`actual_sizes`, print area overlays and recommended pixels).");
  L.push("- No physical sample was ordered (out of scope). Check the first digital proof in the PrintDoors designer before the first real order.");
  L.push("");
  return L.join("\n");
}

for (const p of PRODUCTS) {
  const dir = path.join(OUT, manifest.products[p.key].dir);
  writeFileSync(path.join(dir, "SPEC.md"), spec(p));
  console.log(`wrote ${path.relative(ROOT, path.join(dir, "SPEC.md"))}`);
}
