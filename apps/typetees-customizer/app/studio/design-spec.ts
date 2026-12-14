// Design spec for a product base: what an artwork (made by hand or with an AI
// image model such as Nano Banana) must look like to print well on it. Pure
// functions: the Studio page, the CLI and the tests all build the same text
// and the same guide image from the base's stored data.
//
// Values stored on the base win. Where the base has none, the spec says so and
// gives a recommendation marked UNVERIFIED, to be checked on the first proof.

export type SpecArea = {
  areaKey: string;
  label: string;
  widthMm: number;
  heightMm: number;
  dpi: number;
  bleedMm: number | null;
  safeInsetMm: number | null;
  wraps: boolean;
};

export type SpecZone = {
  id: string;
  label: string;
  kind: string;
  areaId: string;
  box: { x: number; y: number; width: number; height: number };
  font: string;
  color: string;
  maxLength: number;
  uppercase: boolean;
  options: string[];
};

export type SpecInput = {
  base: { key: string; version: number; name: string; category: string; supplier: string; supplierProductId: string };
  variants: { key: string; mockupColours: Record<string, string> }[];
  areas: SpecArea[];
  profile?: { key: string; version: number; name: string; zones: SpecZone[] } | null;
  generatedAt?: Date;
};

/** Smallest dpi Studio accepts for an uploaded master. */
export const SPEC_MIN_DPI = 300;
/** Recommended inset when the base stores none (UNVERIFIED). */
const DEFAULT_SAFE_MM = 5;
/** Recommended clear band each side of a wrap's seam, where the handle sits (UNVERIFIED). */
const DEFAULT_SEAM_MM = 15;

const px = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);
const inch = (mm: number) => (mm / 25.4).toFixed(2);
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Common AI aspect ratios; the closest one to the area is suggested. */
const AI_RATIOS: [string, number][] = [
  ["1:1", 1], ["4:3", 4 / 3], ["3:2", 3 / 2], ["16:9", 16 / 9], ["21:9", 21 / 9], ["3:4", 3 / 4], ["2:3", 2 / 3], ["9:16", 9 / 16], ["4:5", 4 / 5], ["5:4", 5 / 4],
];

export function closestAiRatio(ratio: number) {
  const [name, value] = AI_RATIOS.reduce((best, r) => (Math.abs(Math.log(r[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? r : best));
  return { name, value, offPercent: r1((Math.abs(value - ratio) / ratio) * 100) };
}

export function areaNumbers(a: SpecArea) {
  const safe = a.safeInsetMm ?? DEFAULT_SAFE_MM;
  const seam = a.wraps ? DEFAULT_SEAM_MM : 0;
  return {
    px: { width: px(a.widthMm, a.dpi), height: px(a.heightMm, a.dpi) },
    minPx: { width: px(a.widthMm, SPEC_MIN_DPI), height: px(a.heightMm, SPEC_MIN_DPI) },
    ratio: a.widthMm / a.heightMm,
    safeMm: safe,
    safeStored: a.safeInsetMm !== null,
    seamMm: seam,
    ai: closestAiRatio(a.widthMm / a.heightMm),
  };
}

function zoneMm(z: SpecZone, a: SpecArea) {
  return { x: r1(z.box.x * a.widthMm), y: r1(z.box.y * a.heightMm), w: r1(z.box.width * a.widthMm), h: r1(z.box.height * a.heightMm) };
}

export function specFileName(input: SpecInput, ext: "md" | "png") {
  const profile = input.profile ? `-${input.profile.key}` : "";
  return `design-spec-${input.base.key}-v${input.base.version}${profile}${ext === "png" ? "-guide" : ""}.${ext}`;
}

export function designSpecMarkdown(input: SpecInput) {
  const { base, variants, areas, profile } = input;
  const L: string[] = [];
  const date = (input.generatedAt ?? new Date()).toISOString().slice(0, 10);
  L.push(`# Design spec: ${base.name}`);
  L.push("");
  L.push(`Product base \`${base.key}\` v${base.version} · ${base.category} · ${base.supplier} ${base.supplierProductId}${profile ? ` · personalization \`${profile.key}\` v${profile.version}` : " · no personalization"} · generated ${date} by Typetees Studio.`);
  L.push("");
  L.push("Use this file to design or redesign artwork for this product, by hand or with an AI image model. Upload the result in Studio (New artwork, or New version on an existing artwork).");
  L.push("");

  L.push("## Product");
  L.push("");
  L.push("| Colour (variant) | Handle | Inside |");
  L.push("|---|---|---|");
  for (const v of variants) L.push(`| ${v.key} | ${v.mockupColours.handle ?? "white"} | ${v.mockupColours.inside ?? "white"} |`);
  L.push("");
  L.push("The printed area itself is white on every colour: design for a white background, and check the artwork against each handle colour in the mockups.");
  L.push("");

  for (const a of areas) {
    const n = areaNumbers(a);
    L.push(`## Print area: ${a.label} (\`${a.areaKey}\`)`);
    L.push("");
    L.push("| Item | Value |");
    L.push("|---|---|");
    L.push(`| Printed size | ${a.widthMm} × ${a.heightMm} mm (${inch(a.widthMm)} × ${inch(a.heightMm)} in) |`);
    L.push(`| Master file | **${n.px.width} × ${n.px.height} px** at ${a.dpi} dpi, PNG, sRGB |`);
    L.push(`| Proportions | ${n.ratio.toFixed(3)} : 1 (closest AI ratio **${n.ai.name}**, ${n.ai.offPercent}% off) |`);
    L.push(`| Smallest accepted upload | ${n.minPx.width} × ${n.minPx.height} px (${SPEC_MIN_DPI} dpi); PNG, JPG or WebP within 1% of the proportions. Studio scales it to the master size. |`);
    L.push(`| Bleed | ${a.bleedMm !== null ? `${a.bleedMm} mm` : a.wraps ? "None: the file is the whole printed wrap. Run the background to every edge." : `Not set on the base. Run the background to every edge.`} |`);
    L.push(`| Safe margin | ${n.safeMm} mm from every edge (${px(n.safeMm, a.dpi)} px)${n.safeStored ? "" : " · recommendation, UNVERIFIED"} |`);
    if (a.wraps) {
      L.push(`| Seam and handle | The left and right edges meet behind the handle. Keep text, faces and key shapes at least ${n.seamMm} mm (${px(n.seamMm, a.dpi)} px) from both side edges · recommendation, UNVERIFIED |`);
    }
    L.push("");
    if (a.wraps) {
      const half = r1(a.widthMm / 2);
      L.push(`**Layout.** The wrap shows two faces, one on each side of the handle: the left half (0 to ${half} mm) and the right half (${half} to ${a.widthMm} mm). Put a complete design on each face, or one design centred on each half, so the mug reads well whichever hand holds it.`);
      L.push("");
    }
  }

  if (profile && profile.zones.length) {
    L.push(`## Personalization zones (${profile.name})`);
    L.push("");
    L.push("The customer's text is printed on top of the artwork in these boxes. The artwork must leave each box empty and give it a calm, high-contrast background (a plain label shape works well). Never draw sample text in a box.");
    L.push("");
    L.push("| Zone | Area | Box from top-left (mm) | Box (px) | Text |");
    L.push("|---|---|---|---|---|");
    for (const z of profile.zones) {
      const a = areas.find((x) => x.areaKey === z.areaId);
      if (!a) continue;
      const m = zoneMm(z, a);
      const p = (v: number) => px(v, a.dpi);
      const text = `${z.kind === "choice" ? `one of ${z.options.length} phrases` : `up to ${z.maxLength} characters`}${z.uppercase ? ", capitals" : ""}, ${z.font}, ${z.color}`;
      L.push(`| ${z.label} (\`${z.id}\`) | ${z.areaId} | x ${m.x}, y ${m.y}, ${m.w} × ${m.h} | x ${p(m.x)}, y ${p(m.y)}, ${p(m.w)} × ${p(m.h)} | ${text} |`);
    }
    L.push("");
  } else {
    L.push("## Personalization");
    L.push("");
    L.push("None: the artwork prints as it is. To add a name or a choice later, the design needs empty boxes laid out for a personalization profile; generate this spec with that profile.");
    L.push("");
  }

  L.push("## Do and don't");
  L.push("");
  L.push("- Do: flat artwork only, edge to edge, as it is printed. Original work. Plain white or a designed background, no transparency needed.");
  L.push("- Do: keep lines and text thick enough to print: text at least 3 mm tall, lines at least 0.5 mm.");
  L.push("- Don't: draw a mug, a mockup, a photo scene, a perspective view or shadows of the product.");
  L.push("- Don't: add watermarks, signatures, borders that stop short of the edge, or other brands' logos and characters.");
  L.push("- POD artwork follows its own brief (typographic, vintage, illustrated…). It does not have to use the Typetees colours or mascots.");
  L.push("");

  const first = areas[0];
  if (first) {
    const n = areaNumbers(first);
    L.push("## Prompt for an AI image model (Nano Banana and similar)");
    L.push("");
    L.push(`Set the aspect ratio to **${n.ai.name}** and the highest resolution (4K), then attach the guide image (\`${specFileName(input, "png")}\`) as a layout reference. Replace the parts in brackets.`);
    L.push("");
    L.push("```text");
    L.push(`Flat print-ready artwork for a ${first.wraps ? "full-wrap " : ""}${base.category} print, ${n.ai.name} landscape, edge to edge.`);
    L.push(`Theme: [describe the idea, audience and mood]. Style: [e.g. bold retro typography / cute flat illustration].`);
    L.push(`Colours: [palette]. White or designed background reaching every edge.`);
    const pct = (mm: number, of: number) => Math.ceil((mm / of) * 100);
    if (first.wraps) L.push(`Two faces: one design centred on the left half and one on the right half; keep the outer ${pct(n.seamMm, first.widthMm)}% on the far left and far right free of important details (the handle covers it).`);
    L.push(`Keep everything important at least ${pct(n.safeMm, first.heightMm)}% of the height away from the top and bottom edges.`);
    if (profile?.zones.length) L.push(`Leave the marked boxes empty with a plain light label shape behind them; do not write any sample text there.`);
    L.push("No mug, no mockup, no photo, no perspective, no shadow, no watermark, no signature, no logos of other brands.");
    L.push("```");
    L.push("");
  }

  L.push("## Upload checklist");
  L.push("");
  for (const a of areas) {
    const n = areaNumbers(a);
    L.push(`- [ ] ${a.label}: ${n.px.width} × ${n.px.height} px (or at least ${n.minPx.width} × ${n.minPx.height} px at the same proportions)`);
  }
  L.push("- [ ] Nothing important in the safe margin or next to the seam");
  if (profile?.zones.length) L.push("- [ ] Personalization boxes empty and readable");
  L.push("- [ ] Studio: create the artwork, Approve and lock, Render mockups, check every colour, then Apply");
  L.push("");
  return L.join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Guide image for one area, as SVG at the master's pixel size: safe margin,
 * seam bands and face halves for a wrap, and the personalization boxes.
 * Drawn in neutral greys so an AI model reads it as layout, not style.
 */
export function designGuideSvg(input: SpecInput, areaKey?: string) {
  const a = input.areas.find((x) => x.areaKey === areaKey) ?? input.areas[0];
  if (!a) throw new Error("This base has no print area.");
  const n = areaNumbers(a);
  const W = n.px.width, H = n.px.height;
  const p = (mm: number) => px(mm, a.dpi);
  const stroke = Math.max(2, Math.round(W / 900));
  const font = Math.round(H / 26);
  const s: string[] = [];
  s.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  s.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  if (a.wraps) {
    const band = p(n.seamMm);
    s.push(`<rect x="0" y="0" width="${band}" height="${H}" fill="#e6e6e6"/><rect x="${W - band}" y="0" width="${band}" height="${H}" fill="#e6e6e6"/>`);
    s.push(`<line x1="${W / 2}" y1="0" x2="${W / 2}" y2="${H}" stroke="#9a9a9a" stroke-width="${stroke}" stroke-dasharray="${stroke * 6} ${stroke * 6}"/>`);
    s.push(`<text x="${band / 2}" y="${H / 2}" font-family="Arial, sans-serif" font-size="${font}" fill="#7a7a7a" text-anchor="middle" transform="rotate(-90 ${band / 2} ${H / 2})">HANDLE / SEAM</text>`);
    s.push(`<text x="${W - band / 2}" y="${H / 2}" font-family="Arial, sans-serif" font-size="${font}" fill="#7a7a7a" text-anchor="middle" transform="rotate(90 ${W - band / 2} ${H / 2})">HANDLE / SEAM</text>`);
    s.push(`<text x="${W / 4}" y="${p(n.safeMm) + font * 1.4}" font-family="Arial, sans-serif" font-size="${font}" fill="#9a9a9a" text-anchor="middle">FACE 1</text>`);
    s.push(`<text x="${(3 * W) / 4}" y="${p(n.safeMm) + font * 1.4}" font-family="Arial, sans-serif" font-size="${font}" fill="#9a9a9a" text-anchor="middle">FACE 2</text>`);
  }
  const m = p(n.safeMm);
  s.push(`<rect x="${m}" y="${m}" width="${W - 2 * m}" height="${H - 2 * m}" fill="none" stroke="#b0b0b0" stroke-width="${stroke}" stroke-dasharray="${stroke * 4} ${stroke * 3}"/>`);
  for (const z of input.profile?.zones ?? []) {
    if (z.areaId !== a.areaKey) continue;
    const b = { x: Math.round(z.box.x * W), y: Math.round(z.box.y * H), w: Math.round(z.box.width * W), h: Math.round(z.box.height * H) };
    s.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#f2f2f2" stroke="#6f6f6f" stroke-width="${stroke}"/>`);
    s.push(`<text x="${b.x + b.w / 2}" y="${b.y + b.h / 2 + font / 3}" font-family="Arial, sans-serif" font-size="${Math.min(font, Math.round(b.h * 0.45))}" fill="#6f6f6f" text-anchor="middle">${esc(z.label.toUpperCase())} (KEEP EMPTY)</text>`);
  }
  s.push(`<text x="${W - m - stroke * 4}" y="${H - m - stroke * 4}" font-family="Arial, sans-serif" font-size="${Math.round(font * 0.7)}" fill="#a0a0a0" text-anchor="end">${esc(`${a.label} · ${W}×${H} px · safe ${n.safeMm} mm`)}</text>`);
  s.push("</svg>");
  return s.join("");
}
