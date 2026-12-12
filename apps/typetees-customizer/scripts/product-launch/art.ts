/**
 * Original Typetees launch artwork, drawn as vector SVG in millimetres so every
 * file is built at the supplier's exact print size. Palette and type follow the
 * Typetees Signature identity: Cobalt #2457E6, White, Near Black #111318 and
 * Electric Lime #C8F169; BM Daniel for display type.
 *
 * Each builder returns the artwork of one print area. Personalization zones are
 * left empty (the customizer prints the customer's text there); their boxes are
 * exported from the same layout constants so art and zones never drift apart.
 */

export const C = {
  cobalt: "#2457E6",
  cobaltDeep: "#1A3FB0",
  white: "#FFFFFF",
  ink: "#111318",
  lime: "#C8F169",
} as const;

// Family name as stored in the TTF (resvg matches it case-sensitively).
export const DISPLAY = "BM DANIEL";

export interface Mm {
  /** Physical size of the area in millimetres. */
  w: number;
  h: number;
}

/** Zone box in millimetres, converted to area fractions with `frac`. */
export interface MmBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const frac = (b: MmBox, a: Mm) => ({
  x: round4(b.x / a.w),
  y: round4(b.y / a.h),
  width: round4(b.w / a.w),
  height: round4(b.h / a.h),
});

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const f = (n: number) => (Math.round(n * 1000) / 1000).toString();

export function svgDoc(area: Mm, body: string, opts: { pxWidth: number; background?: string; defs?: string }) {
  const pxH = Math.round((opts.pxWidth * area.h) / area.w);
  const bg = opts.background ? `<rect width="${f(area.w)}" height="${f(area.h)}" fill="${opts.background}"/>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.pxWidth}" height="${pxH}" viewBox="0 0 ${f(area.w)} ${f(area.h)}">` +
    `<defs>${opts.defs ?? ""}</defs>${bg}${body}</svg>`
  );
}

function text(
  s: string,
  x: number,
  y: number,
  size: number,
  opts: { fill?: string; family?: string; weight?: number; anchor?: "start" | "middle" | "end"; spacing?: number; extra?: string } = {},
) {
  const esc = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return (
    `<text x="${f(x)}" y="${f(y)}" font-family="${opts.family ?? DISPLAY}" font-size="${f(size)}"` +
    (opts.weight ? ` font-weight="${opts.weight}"` : "") +
    ` fill="${opts.fill ?? C.ink}" text-anchor="${opts.anchor ?? "middle"}"` +
    (opts.spacing ? ` letter-spacing="${f(opts.spacing)}"` : "") +
    `${opts.extra ?? ""}>${esc}</text>`
  );
}

function star(cx: number, cy: number, r: number, inner = 0.45, points = 5, rot = -90) {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 === 0 ? r : r * inner;
    const a = ((rot + (i * 180) / points) * Math.PI) / 180;
    pts.push(`${f(cx + rr * Math.cos(a))},${f(cy + rr * Math.sin(a))}`);
  }
  return `M${pts.join("L")}Z`;
}

/** Four-point sparkle. */
function sparkle(cx: number, cy: number, r: number) {
  const k = r * 0.22;
  return `M${f(cx)},${f(cy - r)} Q${f(cx + k)},${f(cy - k)} ${f(cx + r)},${f(cy)} Q${f(cx + k)},${f(cy + k)} ${f(cx)},${f(cy + r)} Q${f(cx - k)},${f(cy + k)} ${f(cx - r)},${f(cy)} Q${f(cx - k)},${f(cy - k)} ${f(cx)},${f(cy - r)}Z`;
}

/** Text along a circle arc (top or bottom), letter by letter. */
function arcText(s: string, cx: number, cy: number, r: number, size: number, fill: string, spanDeg: number, bottom = false) {
  const chars = [...s];
  const step = chars.length > 1 ? spanDeg / (chars.length - 1) : 0;
  return chars
    .map((ch, i) => {
      const deg = bottom ? 90 + spanDeg / 2 - i * step : -90 - spanDeg / 2 + i * step;
      const a = (deg * Math.PI) / 180;
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      const rot = bottom ? deg - 90 : deg + 90;
      return text(ch, x, y, size, { fill, extra: ` dominant-baseline="central" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"` });
    })
    .join("");
}

// ===========================================================================
// 1. Skate Club Collection: sticker sheet, 290 x 210 mm, six die-cut stickers
// ===========================================================================

export const STICKER_AREA: Mm = { w: 290, h: 210 };
/** Nickname zone: on the deck nameplate sticker (centre column, top row). */
export const STICKER_NICKNAME: MmBox = { x: 119, y: 49, w: 52, h: 16 };

/** White die-cut border (the supplier cuts around the transparent outline). */
const dieCut = (r: number) =>
  `<filter id="diecut" x="-20%" y="-20%" width="140%" height="140%">` +
  `<feMorphology in="SourceAlpha" operator="dilate" radius="${r}" result="grow"/>` +
  `<feFlood flood-color="#FFFFFF"/><feComposite in2="grow" operator="in" result="border"/>` +
  `<feMerge><feMergeNode in="border"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;

export function stickerSheet(pxWidth: number) {
  const s: string[] = [];
  const g = (body: string) => `<g filter="url(#diecut)">${body}</g>`;

  // S1: Skate Club badge
  {
    const cx = 52, cy = 55, r = 36;
    s.push(
      g(
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.cobalt}"/>` +
          `<circle cx="${cx}" cy="${cy}" r="${r - 3.2}" fill="none" stroke="${C.white}" stroke-width="1.2"/>` +
          `<circle cx="${cx}" cy="${cy}" r="${r - 13}" fill="${C.ink}"/>` +
          arcText("SKATE CLUB", cx, cy, r - 8, 7.6, C.white, 120) +
          arcText("EST. 2026", cx, cy, r - 8.4, 5.2, C.lime, 70, true) +
          `<path d="${star(cx - r + 7.5, cy + 1, 2.4)}" fill="${C.lime}"/><path d="${star(cx + r - 7.5, cy + 1, 2.4)}" fill="${C.lime}"/>` +
          // deck, top view, tilted
          `<g transform="rotate(-32 ${cx} ${cy})">` +
          `<rect x="${cx - 6.5}" y="${cy - 17}" width="13" height="34" rx="6.5" fill="${C.lime}" stroke="${C.white}" stroke-width="1"/>` +
          `<circle cx="${cx - 3.2}" cy="${cy - 10}" r="0.9" fill="${C.ink}"/><circle cx="${cx + 3.2}" cy="${cy - 10}" r="0.9" fill="${C.ink}"/>` +
          `<circle cx="${cx - 3.2}" cy="${cy + 10}" r="0.9" fill="${C.ink}"/><circle cx="${cx + 3.2}" cy="${cy + 10}" r="0.9" fill="${C.ink}"/>` +
          [cy - 10, cy + 10].map((wy) => `<rect x="${cx - 9}" y="${wy - 1.6}" width="3" height="3.2" rx="0.8" fill="${C.white}"/><rect x="${cx + 6}" y="${wy - 1.6}" width="3" height="3.2" rx="0.8" fill="${C.white}"/>`).join("") +
          `</g>`,
      ),
    );
  }

  // S2: "This board belongs to" deck nameplate (personalized)
  {
    const x = 106, y = 30, w = 78, h = 46;
    s.push(
      g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${C.lime}" stroke="${C.ink}" stroke-width="1.6"/>` +
          `<rect x="${x + 4}" y="${y + 4}" width="${w - 8}" height="${h - 8}" rx="${(h - 8) / 2}" fill="none" stroke="${C.ink}" stroke-width="0.6" stroke-dasharray="1.4 1.4"/>` +
          [x + 9, x + w - 9].map((bx) => [y + h / 2 - 5, y + h / 2 + 5].map((by) => `<circle cx="${bx}" cy="${by}" r="1.1" fill="${C.ink}"/>`).join("")).join("") +
          text("THIS BOARD BELONGS TO", x + w / 2, y + 15, 4.6, { fill: C.ink, spacing: 0.25 }) +
          `<path d="M${STICKER_NICKNAME.x + 6},${y + h - 7.5} H${STICKER_NICKNAME.x + STICKER_NICKNAME.w - 6}" stroke="${C.ink}" stroke-width="0.7" stroke-linecap="round"/>`,
      ),
    );
  }

  // S3: Lil' Wheel character
  {
    const cx = 240, cy = 54, r = 27;
    s.push(
      g(
        // speed lines
        [0, 1, 2].map((i) => `<rect x="${cx - r - 13 + i * 3}" y="${cy - 10 + i * 9}" width="${12 - i * 3}" height="3" rx="1.5" fill="${C.lime}" stroke="${C.ink}" stroke-width="0.6"/>`).join("") +
          `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.white}" stroke="${C.ink}" stroke-width="2.2"/>` +
          `<circle cx="${cx}" cy="${cy}" r="${r - 7}" fill="none" stroke="${C.ink}" stroke-width="0.8" stroke-dasharray="2 2.4"/>` +
          `<circle cx="${cx}" cy="${cy}" r="9.5" fill="${C.cobalt}" stroke="${C.ink}" stroke-width="1.4"/>` +
          // face on the hub
          `<ellipse cx="${cx - 3.4}" cy="${cy - 1.8}" rx="1.3" ry="1.9" fill="${C.white}"/><ellipse cx="${cx + 3.4}" cy="${cy - 1.8}" rx="1.3" ry="1.9" fill="${C.white}"/>` +
          `<path d="M${cx - 4},${cy + 2.6} Q${cx},${cy + 6.6} ${cx + 4},${cy + 2.6}" fill="none" stroke="${C.white}" stroke-width="1.2" stroke-linecap="round"/>` +
          // cheeky motion sparkle
          `<path d="${sparkle(cx + r - 2, cy - r + 3, 6)}" fill="${C.lime}" stroke="${C.ink}" stroke-width="0.8"/>` +
          text("LIL' WHEEL", cx, cy + r + 9, 6.4, { fill: C.ink }),
      ),
    );
  }

  // S4: Send It lightning bolt
  {
    const ox = 22, oy = 112;
    const bolt = `M${ox + 34},${oy} L${ox + 6},${oy + 46} L${ox + 24},${oy + 46} L${ox + 14},${oy + 84} L${ox + 52},${oy + 30} L${ox + 33},${oy + 30} L${ox + 44},${oy} Z`;
    s.push(
      g(
        `<path d="${bolt}" fill="${C.lime}" stroke="${C.ink}" stroke-width="2" stroke-linejoin="round"/>` +
          text("SEND IT", ox + 27, oy + 42, 6.4, { fill: C.ink, extra: ` transform="rotate(-10 ${ox + 27} ${oy + 40})"` }),
      ),
    );
  }

  // S5: Grip it & rip it word stack
  {
    const cx = 145, cy = 150;
    s.push(
      g(
        `<g transform="rotate(-6 ${cx} ${cy})">` +
          `<rect x="${cx - 44}" y="${cy - 30}" width="88" height="60" rx="6" fill="${C.cobalt}"/>` +
          text("GRIP IT", cx, cy - 8, 17, { fill: C.white }) +
          text("& RIP IT", cx, cy + 15, 17, { fill: C.white }) +
          `<path d="M${cx - 34},${cy + 22} C${cx - 10},${cy + 30} ${cx + 14},${cy + 18} ${cx + 36},${cy + 24}" fill="none" stroke="${C.lime}" stroke-width="3" stroke-linecap="round"/>` +
          `</g>`,
      ),
    );
  }

  // S6: Bail. Repeat. Land. checklist ticket
  {
    const x = 204, y = 116, w = 66, h = 74;
    const notch = `M${x},${y + 6} Q${x},${y} ${x + 6},${y} H${x + w - 6} Q${x + w},${y} ${x + w},${y + 6} V${y + h / 2 - 5} A5 5 0 0 0 ${x + w},${y + h / 2 + 5} V${y + h - 6} Q${x + w},${y + h} ${x + w - 6},${y + h} H${x + 6} Q${x},${y + h} ${x},${y + h - 6} V${y + h / 2 + 5} A5 5 0 0 0 ${x},${y + h / 2 - 5} Z`;
    const rows = ["BAIL", "REPEAT", "LAND"];
    s.push(
      g(
        `<path d="${notch}" fill="${C.ink}"/>` +
          text("TODAY'S PLAN", x + w / 2, y + 12, 5.4, { fill: C.lime, spacing: 0.3 }) +
          `<path d="M${x + 6},${y + 17} H${x + w - 6}" stroke="${C.white}" stroke-width="0.5" stroke-dasharray="1.2 1.2"/>` +
          rows
            .map((r, i) => {
              const ry = y + 30 + i * 15;
              const done = i < 2;
              return (
                `<rect x="${x + 8}" y="${ry - 5.5}" width="7.5" height="7.5" rx="1.4" fill="none" stroke="${C.white}" stroke-width="1"/>` +
                (done ? `<path d="M${x + 9.4},${ry - 1.8} l2.2,2.4 l4.4,-5.6" fill="none" stroke="${C.lime}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>` : "") +
                text(r + (i < 2 ? "." : "!"), x + 20, ry + 1.6, 8.6, { fill: C.white, anchor: "start" })
              );
            })
            .join(""),
      ),
    );
  }

  return svgDoc(STICKER_AREA, s.join(""), { pxWidth, defs: dieCut(2.6) });
}

// ===========================================================================
// 2. Tropical After Hours: all-over print Hawaiian shirt
// ===========================================================================

/** One repeat of the seamless pattern, in mm. */
const TILE = 240;

/** Split leaf: smooth lens silhouette with slits cut in the background color. */
function leaf(cx: number, cy: number, len: number, rot: number, fill: string, bg: string) {
  const w = len * 0.5;
  const body = `M0,0 C${f(w * 0.9)},${f(-len * 0.12)} ${f(w * 1.1)},${f(-len * 0.7)} 0,${f(-len)} C${f(-w * 1.1)},${f(-len * 0.7)} ${f(-w * 0.9)},${f(-len * 0.12)} 0,0Z`;
  const slits = [0.28, 0.45, 0.62, 0.78]
    .map((t, i) => {
      const y = -len * t;
      const reach = w * (0.95 - i * 0.12);
      const inner = w * 0.16;
      return (
        `M${f(inner)},${f(y)} Q${f(reach * 0.6)},${f(y - len * 0.02)} ${f(reach * 1.05)},${f(y - len * 0.1)}` +
        ` M${f(-inner)},${f(y + len * 0.04)} Q${f(-reach * 0.6)},${f(y + len * 0.02)} ${f(-reach * 1.05)},${f(y - len * 0.06)}`
      );
    })
    .join(" ");
  return (
    `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${f(rot)})">` +
    `<path d="M0,${f(len * 0.18)} L0,0" stroke="${fill}" stroke-width="${f(len * 0.04)}" stroke-linecap="round"/>` +
    `<path d="${body}" fill="${fill}"/>` +
    `<path d="${slits}" fill="none" stroke="${bg}" stroke-width="${f(len * 0.035)}" stroke-linecap="round"/>` +
    `<path d="M0,0 Q${f(w * 0.05)},${f(-len * 0.5)} 0,${f(-len * 0.9)}" fill="none" stroke="${bg}" stroke-opacity="0.55" stroke-width="${f(len * 0.018)}" stroke-linecap="round"/>` +
    `</g>`
  );
}

function hibiscus(cx: number, cy: number, r: number, rot: number) {
  const petals = Array.from({ length: 5 }, (_, i) => {
    const a = i * 72;
    return `<ellipse cx="0" cy="${f(-r * 0.55)}" rx="${f(r * 0.42)}" ry="${f(r * 0.6)}" fill="${C.lime}" transform="rotate(${a})"/>`;
  }).join("");
  return (
    `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${f(rot)})">${petals}` +
    `<circle r="${f(r * 0.22)}" fill="${C.ink}"/>` +
    `<path d="M0,0 Q${f(r * 0.3)},${f(-r * 0.5)} ${f(r * 0.15)},${f(-r * 0.95)}" stroke="${C.white}" stroke-width="${f(r * 0.06)}" fill="none" stroke-linecap="round"/>` +
    `<circle cx="${f(r * 0.15)}" cy="${f(-r * 0.98)}" r="${f(r * 0.07)}" fill="${C.white}"/>` +
    `</g>`
  );
}

function moon(cx: number, cy: number, r: number) {
  // Crescent: a white disc with a background-colored disc cut over it.
  return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${C.white}"/><circle cx="${f(cx + r * 0.42)}" cy="${f(cy - r * 0.18)}" r="${f(r * 0.86)}" fill="${C.ink}"/>`;
}

function palm(cx: number, cy: number, s: number) {
  const frond = (rot: number) =>
    `<path d="M0,0 C${f(s * 0.3)},${f(-s * 0.18)} ${f(s * 0.62)},${f(-s * 0.1)} ${f(s * 0.8)},${f(s * 0.12)} C${f(s * 0.55)},${f(-s * 0.02)} ${f(s * 0.3)},${f(-s * 0.02)} 0,0Z" fill="${C.cobalt}" transform="rotate(${rot})"/>`;
  return (
    `<g transform="translate(${f(cx)} ${f(cy)})">` +
    `<path d="M0,0 C${f(s * 0.08)},${f(s * 0.45)} ${f(-s * 0.05)},${f(s * 0.8)} ${f(s * 0.06)},${f(s * 1.15)}" stroke="${C.cobalt}" stroke-width="${f(s * 0.07)}" fill="none" stroke-linecap="round"/>` +
    [-160, -120, -60, -20, 20].map(frond).join("") +
    `</g>`
  );
}

/** Motifs of one tile; drawn 3x3 times with offsets so edges wrap seamlessly. */
function tileMotifs() {
  const m: string[] = [];
  const L = (x: number, y: number, len: number, rot: number, deep = false) => m.push(leaf(x, y, len, rot, deep ? C.cobaltDeep : C.cobalt, C.ink));
  L(40, 110, 96, -38);
  L(176, 228, 104, 28);
  L(214, 70, 64, 142, true);
  L(98, 214, 58, -128, true);
  L(140, 120, 46, 70, true);
  m.push(palm(122, 46, 44));
  m.push(palm(20, 200, 30));
  m.push(hibiscus(108, 150, 22, 12));
  m.push(hibiscus(26, 30, 16, -24));
  m.push(hibiscus(206, 160, 13, 40));
  m.push(hibiscus(66, 66, 9, 70));
  m.push(moon(176, 26, 11));
  m.push(moon(62, 182, 7));
  for (const [x, y, r] of [[14, 76, 3.2], [92, 100, 2.4], [200, 120, 3.6], [150, 186, 2.6], [232, 214, 2.8], [160, 84, 2]] as const) {
    m.push(`<path d="${sparkle(x, y, r)}" fill="${C.white}"/>`);
  }
  m.push(
    `<g transform="translate(150 6) rotate(-10)"><rect width="40" height="13" rx="6.5" fill="none" stroke="${C.lime}" stroke-width="1.3"/>` +
      text("OPEN LATE", 20, 9, 6, { fill: C.lime }) +
      `</g>`,
  );
  return m.join("");
}

function patternDefs() {
  const motifs = tileMotifs();
  const copies = [-1, 0, 1]
    .flatMap((dx) => [-1, 0, 1].map((dy) => `<g transform="translate(${dx * TILE} ${dy * TILE})">${motifs}</g>`))
    .join("");
  return (
    `<pattern id="tah" patternUnits="userSpaceOnUse" width="${TILE}" height="${TILE}">` +
    `<rect width="${TILE}" height="${TILE}" fill="${C.ink}"/>${copies}</pattern>`
  );
}

export const HAWAIIAN_DPI = 150;
/** Print areas (720 mm canvas width per supplier panel, aspect from its print area). */
export const HAWAIIAN_AREAS: Record<string, Mm & { label: string }> = {
  front: { label: "Front", w: 720, h: (720 * 476.05) / 395.42 },
  back: { label: "Back", w: 720, h: (720 * 471.06) / 393.43 },
  "sleeve-left": { label: "Left sleeve", w: 720, h: (720 * 150.7) / 307.77 },
  "sleeve-right": { label: "Right sleeve", w: 720, h: (720 * 151.7) / 308.76 },
  collar: { label: "Collar", w: 720, h: (720 * 60.88) / 288.84 },
};
/**
 * Chest monogram on the wearer's left (viewer's right) half of the front panel.
 * PROVISIONAL: measured from the supplier's public template overlay; confirm in
 * the PrintDoors designer before production.
 */
const CHEST = { cx: 0.675, cy: 0.255, r: 52 };
export const HAWAIIAN_INITIALS: MmBox = (() => {
  const a = HAWAIIAN_AREAS.front;
  const cx = CHEST.cx * a.w, cy = CHEST.cy * a.h;
  return { x: cx - 34, y: cy - 22, w: 68, h: 40 };
})();

export function hawaiianPanel(areaId: keyof typeof HAWAIIAN_AREAS, pxWidth: number) {
  const a = HAWAIIAN_AREAS[areaId];
  let body = `<rect width="${f(a.w)}" height="${f(a.h)}" fill="url(#tah)"/>`;
  if (areaId === "front") {
    const cx = CHEST.cx * a.w, cy = CHEST.cy * a.h;
    body +=
      `<circle cx="${f(cx)}" cy="${f(cy)}" r="${CHEST.r}" fill="${C.ink}"/>` +
      `<circle cx="${f(cx)}" cy="${f(cy)}" r="${CHEST.r - 4}" fill="none" stroke="${C.lime}" stroke-width="2"/>` +
      arcText("TROPICAL", cx, cy, CHEST.r - 12, 9, C.white, 92) +
      arcText("AFTER HOURS", cx, cy, CHEST.r - 12.5, 7.4, C.white, 112, true) +
      `<path d="${star(cx - CHEST.r + 13, cy, 3.2)}" fill="${C.lime}"/><path d="${star(cx + CHEST.r - 13, cy, 3.2)}" fill="${C.lime}"/>`;
  }
  return svgDoc(a, body, { pxWidth, defs: patternDefs() });
}

/** The repeat as a square file (supplier suggests 4252 x 4252 px). */
export function hawaiianTile(pxWidth: number) {
  const a: Mm = { w: TILE * 2, h: TILE * 2 };
  return svgDoc(a, `<rect width="${a.w}" height="${a.h}" fill="url(#tah)"/>`, { pxWidth, defs: patternDefs() });
}

// ===========================================================================
// 3. Daily Mood Club: 11 oz two-tone mug, full wrap 225 x 96.4 mm
// ===========================================================================

// Supplier-recommended file: 4429 x 1897 px at 225 mm wide.
export const MUG_AREA: Mm = { w: 225, h: (225 * 1897) / 4429 };
// The handle sits at the wrap's seam (left/right edges): the two faces are the
// left half (handle on the right when held in the right hand) and right half.
export const MUG_MOOD: MmBox = { x: 131, y: 40.5, w: 78, h: 13 };
export const MUG_NAME: MmBox = { x: 140, y: 68, w: 60, h: 12 };

export function mugWrap(pxWidth: number) {
  const a = MUG_AREA;
  const s: string[] = [];
  // Left face: masthead and mood meter.
  const lx = 56;
  s.push(text("DAILY", lx, 25, 15, { fill: C.cobalt }));
  s.push(text("MOOD", lx, 42, 15, { fill: C.cobalt }));
  s.push(text("CLUB", lx, 59, 15, { fill: C.cobalt }));
  // Mood meter gauge
  const gx = lx, gy = 86, gr = 17;
  const seg = (from: number, to: number, color: string) => {
    const p = (deg: number, r: number) => [gx + r * Math.cos((deg * Math.PI) / 180), gy + r * Math.sin((deg * Math.PI) / 180)];
    const [x1, y1] = p(from, gr), [x2, y2] = p(to, gr), [x3, y3] = p(to, gr - 5), [x4, y4] = p(from, gr - 5);
    return `<path d="M${f(x1)},${f(y1)} A${gr} ${gr} 0 0 1 ${f(x2)},${f(y2)} L${f(x3)},${f(y3)} A${gr - 5} ${gr - 5} 0 0 0 ${f(x4)},${f(y4)}Z" fill="${color}"/>`;
  };
  s.push(seg(180, 238, C.ink), seg(240, 298, C.cobalt), seg(300, 360, C.lime));
  s.push(`<path d="M${gx},${gy} L${f(gx + 12 * Math.cos((-40 * Math.PI) / 180))},${f(gy + 12 * Math.sin((-40 * Math.PI) / 180))}" stroke="${C.ink}" stroke-width="1.6" stroke-linecap="round"/><circle cx="${gx}" cy="${gy}" r="2" fill="${C.ink}"/>`);
  s.push(text("MEH", gx - gr - 2, gy + 1, 3.6, { fill: C.ink, anchor: "end" }));
  s.push(text("OK", gx, gy - gr - 2, 3.6, { fill: C.ink }));
  s.push(text("ICONIC", gx + gr + 2, gy + 1, 3.6, { fill: C.ink, anchor: "start" }));
  // Sparkles around the masthead
  for (const [x, y, r, c] of [[24, 18, 3, C.lime], [88, 30, 2.2, C.cobalt], [22, 52, 1.8, C.cobalt], [90, 60, 3.4, C.lime]] as const) {
    s.push(`<path d="${sparkle(x, y, r)}" fill="${c}" stroke="${C.ink}" stroke-width="0.35"/>`);
  }
  // Right face: membership card frame for the personalization.
  const cx = 170;
  s.push(`<rect x="${cx - 49}" y="12" width="98" height="76" rx="7" fill="${C.cobalt}"/>`);
  s.push(`<rect x="${cx - 46}" y="15" width="92" height="70" rx="5" fill="none" stroke="${C.white}" stroke-width="0.6" stroke-dasharray="1.6 1.4"/>`);
  s.push(text("TODAY'S MOOD", cx, 30, 6.2, { fill: C.lime, spacing: 0.4 }));
  // white label strips behind the zones keep text readable on the cobalt card
  s.push(`<rect x="${MUG_MOOD.x - 2}" y="${MUG_MOOD.y - 2}" width="${MUG_MOOD.w + 4}" height="${MUG_MOOD.h + 4}" rx="3" fill="${C.white}"/>`);
  s.push(text("MEMBER", cx, 64.5, 4.4, { fill: C.white, spacing: 0.6 }));
  s.push(`<rect x="${MUG_NAME.x - 2}" y="${MUG_NAME.y - 1.5}" width="${MUG_NAME.w + 4}" height="${MUG_NAME.h + 3}" rx="3" fill="${C.lime}"/>`);
  s.push(`<path d="${star(cx - 40, 76, 2.6)}" fill="${C.lime}"/><path d="${star(cx + 40, 76, 2.6)}" fill="${C.lime}"/>`);
  return svgDoc(a, s.join(""), { pxWidth, background: C.white });
}

// ===========================================================================
// 4. Stay Hydrated Club: 20 oz straight tumbler, wrap 231.5 x 209.3 mm
// ===========================================================================

// Supplier-recommended file: 2681 x 2421 px at 231.5 mm wide.
export const TUMBLER_AREA: Mm = { w: 231.5, h: (231.5 * 2421) / 2681 };
export const TUMBLER_NAME: MmBox = { x: 146, y: 148, w: 62, h: 16 };

export function tumblerWrap(pxWidth: number) {
  const a = TUMBLER_AREA;
  const s: string[] = [];
  // Wave bands
  const wave = (y: number, amp: number, color: string) => {
    let d = `M0,${f(y)}`;
    for (let x = 0; x <= a.w; x += 23.15) d += ` q${11.575},${f(-amp)} 23.15,0`;
    return `<path d="${d} V${f(a.h)} H0Z" fill="${color}"/>`;
  };
  s.push(wave(a.h * 0.72, 7, C.cobaltDeep));
  s.push(wave(a.h * 0.82, 6, C.ink));
  // Vertical masthead on the first face
  s.push(
    `<g transform="translate(46 ${f(a.h * 0.48)}) rotate(-90)">` +
      text("STAY", 0, -14, 22, { fill: C.white }) +
      text("HYDRATED", 0, 6, 22, { fill: C.lime }) +
      text("CLUB", 0, 26, 22, { fill: C.white }) +
      `</g>`,
  );
  // "Drip" the droplet mascot
  const dx = 112, dy = 74;
  s.push(
    `<path d="M${dx},${dy - 30} C${dx + 6},${dy - 16} ${dx + 22},${dy - 4} ${dx + 22},${dy + 10} A22 22 0 0 1 ${dx - 22},${dy + 10} C${dx - 22},${dy - 4} ${dx - 6},${dy - 16} ${dx},${dy - 30}Z" fill="${C.lime}" stroke="${C.ink}" stroke-width="1.6"/>` +
      `<ellipse cx="${dx - 7}" cy="${dy + 6}" rx="2.6" ry="3.6" fill="${C.ink}"/><ellipse cx="${dx + 7}" cy="${dy + 6}" rx="2.6" ry="3.6" fill="${C.ink}"/>` +
      `<circle cx="${dx - 6.2}" cy="${dy + 4.6}" r="0.9" fill="${C.white}"/><circle cx="${dx + 7.8}" cy="${dy + 4.6}" r="0.9" fill="${C.white}"/>` +
      `<path d="M${dx - 6},${dy + 15} Q${dx},${dy + 21} ${dx + 6},${dy + 15}" fill="none" stroke="${C.ink}" stroke-width="1.4" stroke-linecap="round"/>` +
      `<path d="M${dx - 15},${dy - 2} Q${dx - 13},${dy - 12} ${dx - 6},${dy - 18}" fill="none" stroke="${C.white}" stroke-width="2" stroke-linecap="round"/>` +
      text("DRIP SAYS SIP.", dx, dy + 46, 7.2, { fill: C.white }),
  );
  // Refill tracker
  const tx = 214;
  for (let i = 0; i < 8; i++) {
    const y = 24 + i * 13;
    s.push(`<path d="M${tx - 6},${y} H${tx}" stroke="${C.white}" stroke-width="1" stroke-linecap="round"/>`);
    s.push(text(String(8 - i), tx - 9, y + 1.6, 4.6, { fill: C.white, anchor: "end" }));
  }
  s.push(text("REFILLS", tx - 3, 18, 3.8, { fill: C.lime }));
  // Member badge for the name
  const bx = TUMBLER_NAME.x + TUMBLER_NAME.w / 2;
  s.push(`<rect x="${TUMBLER_NAME.x - 6}" y="${TUMBLER_NAME.y - 13}" width="${TUMBLER_NAME.w + 12}" height="${TUMBLER_NAME.h + 19}" rx="8" fill="${C.ink}" stroke="${C.lime}" stroke-width="1"/>`);
  s.push(text("CLUB MEMBER", bx, TUMBLER_NAME.y - 4, 5, { fill: C.lime, spacing: 0.5 }));
  for (const [x, y, r] of [[150, 30, 3], [180, 58, 2], [20, 160, 2.4], [96, 128, 1.8]] as const) {
    s.push(`<path d="${sparkle(x, y, r)}" fill="${C.white}"/>`);
  }
  return svgDoc(a, s.join(""), { pxWidth, background: C.cobalt });
}

// ===========================================================================
// 5. Pixel Playground: iPhone 17 series silicone case back
// ===========================================================================

/** Base layout at the iPhone 17 aspect (1437 x 2972 px suggested by the supplier). */
export const PHONE_AREA: Mm = { w: 74.93, h: 154.97 };
export const PHONE_NAME: MmBox = { x: 14, y: 124, w: 47, h: 9.5 };

export function phoneBack(pxWidth: number) {
  const a = PHONE_AREA;
  const s: string[] = [];
  // faint 10 mm grid
  for (let y = 0; y < a.h; y += 10) s.push(`<path d="M0,${f(y)} H${f(a.w)}" stroke="${C.white}" stroke-opacity="0.08" stroke-width="0.2"/>`);
  for (let x = 0; x < a.w; x += 10) s.push(`<path d="M${f(x)},0 V${f(a.h)}" stroke="${C.white}" stroke-opacity="0.08" stroke-width="0.2"/>`);
  // Pixel sprites: each "#" is one square; squares overlap a hair so no seams show.
  const px = (ox: number, oy: number, rows: string[], color: string, u = 2.5) =>
    rows
      .map((row, r) =>
        [...row]
          .map((ch, c) => (ch === "#" ? `<rect x="${f(ox + c * u)}" y="${f(oy + r * u)}" width="${f(u + 0.06)}" height="${f(u + 0.06)}" fill="${color}"/>` : ""))
          .join(""),
      )
      .join("");
  const HEART = [" ## ## ", "#######", "#######", " ##### ", "  ###  ", "   #   "];
  const CLOUD = ["   ###    ", "  #####   ", " ######## ", "##########", " ######## "];
  const PAD = ["  ##  ", "  ##  ", "######", "######", "  ##  ", "  ##  "];
  const COIN = [" ### ", "## ##", "# # #", "## ##", " ### "];
  // Camera sits top-left: keep that corner (about 45 x 45 mm) free of key art.
  s.push(px(47, 10, CLOUD, C.white));
  s.push(px(58, 31, COIN, C.lime));
  s.push(px(8, 50, HEART, C.lime));
  s.push(px(52, 52, PAD, C.white));
  s.push(px(32, 62, COIN, C.lime, 1.6));
  // Pixel title "PLAY", centred.
  const L: Record<string, string[]> = {
    P: ["###", "# #", "###", "#  ", "#  "],
    L: ["#  ", "#  ", "#  ", "#  ", "###"],
    A: [" # ", "# #", "###", "# #", "# #"],
    Y: ["# #", "# #", " # ", " # ", " # "],
  };
  const u = 3.4;
  let lx = (a.w - 15 * u) / 2;
  for (const ch of "PLAY") {
    s.push(px(lx, 77, L[ch], C.white, u));
    lx += u * 4;
  }
  s.push(text("PIXEL PLAYGROUND", a.w / 2, 104, 4.4, { fill: C.lime, spacing: 0.35 }));
  // Player plate for the name
  s.push(`<rect x="${PHONE_NAME.x - 3}" y="${PHONE_NAME.y - 7}" width="${PHONE_NAME.w + 6}" height="${PHONE_NAME.h + 10.5}" rx="2.5" fill="${C.ink}" stroke="${C.lime}" stroke-width="0.6"/>`);
  s.push(text("PLAYER 1", a.w / 2, PHONE_NAME.y - 2.2, 3.2, { fill: C.lime, spacing: 0.4 }));
  s.push(text("PRESS START", a.w / 2, 148, 3.2, { fill: C.white, spacing: 0.5 }));
  return svgDoc(a, s.join(""), { pxWidth, background: C.cobalt });
}

// ===========================================================================
// 6. Tiny Sidekick: AirPods (1st/2nd gen) case, front 35 x 35.4 mm
// ===========================================================================

export const AIRPODS_AREA: Mm = { w: 35, h: (35 * 379.46) / 375.26 };
export const AIRPODS_INITIALS: MmBox = { x: 8, y: 25.4, w: 19, h: 6.6 };

export function airpodsFront(pxWidth: number) {
  const a = AIRPODS_AREA;
  const cx = a.w / 2, cy = 14.5;
  const body =
    `<rect width="${f(a.w)}" height="${f(a.h)}" rx="4" fill="${C.cobalt}"/>` +
    // "Bloop": a tiny cloud sidekick
    `<path d="M${cx - 9},${cy + 5} a4.4 4.4 0 0 1 0.6,-8.6 a5.6 5.6 0 0 1 10.4,-2 a4.6 4.6 0 0 1 7,4.4 a3.6 3.6 0 0 1 -0.6,6.2 Z" fill="${C.lime}" stroke="${C.ink}" stroke-width="0.7" stroke-linejoin="round"/>` +
    `<circle cx="${cx - 2.6}" cy="${cy + 0.6}" r="0.9" fill="${C.ink}"/><circle cx="${cx + 2.6}" cy="${cy + 0.6}" r="0.9" fill="${C.ink}"/>` +
    `<path d="M${cx - 1.4},${cy + 2.6} Q${cx},${cy + 3.8} ${cx + 1.4},${cy + 2.6}" fill="none" stroke="${C.ink}" stroke-width="0.5" stroke-linecap="round"/>` +
    `<path d="${sparkle(cx + 10.5, cy - 7, 1.8)}" fill="${C.white}"/><path d="${sparkle(cx - 11, cy - 6, 1.2)}" fill="${C.white}"/>` +
    text("TINY SIDEKICK", cx, 23.4, 2.6, { fill: C.white, spacing: 0.25 });
  return svgDoc(a, body, { pxWidth });
}
