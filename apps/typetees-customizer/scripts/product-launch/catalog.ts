/**
 * The six Typetees launch products: supplier mapping (PrintDoors), listing copy,
 * pricing, print areas and personalization zones. Single source of truth for
 * the artwork build, the docs and the dev-store setup script.
 *
 * Supplier data was read from PrintDoors' public catalogue API and product
 * pages on 2026-12-12 (see docs/product-launch/PRINTDOORS_PRODUCT_RESEARCH.md).
 */
import type { PersonalizationZone, TemplateConfig } from "../../app/customizer/schema";
import { defaultTemplateConfig, parseTemplateConfig } from "../../app/customizer/schema";
import * as A from "./art";

export interface SupplierVariant {
  /** Shopify option values, e.g. ["L"] or ["Black"]. */
  options: string[];
  /** PrintDoors ids used when placing the order. */
  sizeId: number;
  colorId: number;
  /** PrintDoors variant (stock SKU item) code. */
  skuCode: string;
  /** List price 1-9 pcs, USD. */
  cost: number;
  weightG: number;
}

export interface LaunchArea {
  id: string;
  label: string;
  mm: A.Mm;
  /** PrintDoors design side (view_id). */
  viewId: number;
  /** Builds the artwork SVG at a pixel width. */
  art: (pxWidth: number) => string;
}

export interface LaunchProduct {
  key: string;
  handle: string;
  title: string;
  collection: string;
  productType: string;
  tags: string[];
  descriptionHtml: string;
  optionName: string;
  price: string;
  compareAtPrice?: string;
  supplier: {
    productId: number;
    code: string;
    name: string;
    url: string;
    method: string;
    origin: string;
    /** Standard US shipping per unit, USD (from PrintDoors' calculator inputs). */
    shipping: { method: string; cost: number | [number, number]; days: string };
  };
  variants: SupplierVariant[];
  dpi: number;
  areas: LaunchArea[];
  zones: PersonalizationZone[];
  status: "provisional" | "ready-for-review";
  notes: string[];
}

const zone = (z: Partial<PersonalizationZone> & Pick<PersonalizationZone, "id" | "areaId" | "label" | "font" | "color" | "box" | "maxSizePt" | "minSizePt">): PersonalizationZone => ({
  kind: "text",
  options: [],
  placeholder: "",
  defaultValue: "",
  required: true,
  maxLength: 12,
  uppercase: true,
  align: "center",
  rotation: 0,
  ...z,
});

const pd = (id: number) => `https://www.printdoors.com/products/${id}`;

export const PRODUCTS: LaunchProduct[] = [
  {
    key: "stickers",
    handle: "skate-club-sticker-sheet",
    title: "Skate Club Sticker Sheet",
    collection: "Skate Club Collection",
    productType: "Stickers",
    tags: ["skate-club", "stickers", "personalized", "launch-2026"],
    descriptionHtml:
      "<p>Six die-cut stickers for your board, laptop or water bottle, all drawn in-house for the Skate Club Collection. One of them is yours alone: the deck nameplate prints the nickname you type in.</p>" +
      "<ul><li>Sheet size 11.4 × 8.3 in, six die-cut stickers</li><li>Waterproof, glossy sticker paper</li><li>Personalize the nameplate with up to 10 characters; the other five designs stay as drawn</li><li>Made to order</li></ul>",
    optionName: "Title",
    price: "12.00",
    supplier: {
      productId: 7066,
      code: "5W6BZI",
      name: "Waterproof Sticker (Custom Shape) | Paper",
      url: pd(7066),
      method: "Digital printing, cut to shape",
      origin: "China",
      shipping: { method: "Standard shipping", cost: 5.54, days: "10-20 business days" },
    },
    variants: [{ options: ["Default Title"], sizeId: 39, colorId: 6, skuCode: "DSBXBQ", cost: 1.3, weightG: 60 }],
    dpi: 300,
    areas: [{ id: "sheet", label: "Sticker sheet", mm: A.STICKER_AREA, viewId: 1, art: A.stickerSheet }],
    zones: [
      zone({
        id: "nickname",
        areaId: "sheet",
        label: "Your nickname",
        placeholder: "e.g. SKY",
        maxLength: 10,
        font: "Permanent Marker",
        color: A.C.ink,
        box: A.frac(A.STICKER_NICKNAME, A.STICKER_AREA),
        maxSizePt: 36,
        minSizePt: 12,
      }),
    ],
    status: "provisional",
    notes: [
      "PrintDoors' 'Skateboard Sticker' (AX6P73) is skateboard grip tape (9x33 in), not stickers, so the sheet uses Waterproof Sticker (Custom Shape).",
      "Whether one sheet is cut into six separate stickers (kiss-cut) is not stated on the product page: confirm with PrintDoors before launch.",
    ],
  },
  {
    key: "hawaiian",
    handle: "tropical-after-hours-hawaiian-shirt",
    title: "Tropical After Hours Hawaiian Shirt",
    collection: "Tropical After Hours",
    productType: "Shirts",
    tags: ["tropical-after-hours", "hawaiian-shirt", "all-over-print", "personalized", "launch-2026"],
    descriptionHtml:
      "<p>A night-time take on the classic camp shirt: cobalt leaves, electric lime hibiscus and a moon over the palms, printed edge to edge. The chest badge carries your initials.</p>" +
      "<ul><li>Lightweight polyester, all-over print</li><li>Camp collar, short sleeves, button front, no chest pocket</li><li>Add up to 3 initials to the chest badge</li><li>Hand or machine wash below 113°F (45°C), do not bleach</li><li>Made to order</li></ul>",
    optionName: "Size",
    price: "49.00",
    supplier: {
      productId: 2254,
      code: "NE2IVD",
      name: "All-Over Print Hawaiian Shirt (No chest pocket) | Polyester",
      url: pd(2254),
      method: "Thermal transfer (sublimation), all-over print",
      origin: "China",
      shipping: { method: "Standard shipping", cost: [9.38, 11.29], days: "10-20 business days" },
    },
    variants: [
      { options: ["XS"], sizeId: 90, colorId: 6, skuCode: "THT96J", cost: 10.77, weightG: 215 },
      { options: ["S"], sizeId: 20, colorId: 6, skuCode: "JUJZ4W", cost: 10.77, weightG: 225 },
      { options: ["M"], sizeId: 21, colorId: 6, skuCode: "LTDCKH", cost: 10.77, weightG: 235 },
      { options: ["L"], sizeId: 22, colorId: 6, skuCode: "97E2WP", cost: 10.77, weightG: 245 },
      { options: ["XL"], sizeId: 23, colorId: 6, skuCode: "6CR2TK", cost: 10.77, weightG: 255 },
      { options: ["2XL"], sizeId: 24, colorId: 6, skuCode: "733RKV", cost: 10.77, weightG: 265 },
      { options: ["3XL"], sizeId: 25, colorId: 6, skuCode: "AQTDYV", cost: 10.77, weightG: 275 },
      { options: ["4XL"], sizeId: 91, colorId: 6, skuCode: "4VIL65", cost: 10.77, weightG: 285 },
      { options: ["5XL"], sizeId: 92, colorId: 6, skuCode: "MWL596", cost: 10.77, weightG: 295 },
    ],
    dpi: A.HAWAIIAN_DPI,
    areas: (Object.keys(A.HAWAIIAN_AREAS) as (keyof typeof A.HAWAIIAN_AREAS)[]).map((id, i) => ({
      id,
      label: A.HAWAIIAN_AREAS[id].label,
      mm: A.HAWAIIAN_AREAS[id],
      viewId: i + 1,
      art: (px: number) => A.hawaiianPanel(id, px),
    })),
    zones: [
      zone({
        id: "initials",
        areaId: "front",
        label: "Your initials",
        placeholder: "e.g. JLR",
        maxLength: 3,
        font: "Pacifico",
        color: A.C.lime,
        box: A.frac(A.HAWAIIAN_INITIALS, A.HAWAIIAN_AREAS.front),
        maxSizePt: 90,
        minSizePt: 40,
      }),
    ],
    status: "provisional",
    notes: [
      "Panel sizes are derived from PrintDoors' design canvas (720 mm canvas width, print-area aspect). Confirm panel dimensions and the chest position in the PrintDoors designer before ordering.",
    ],
  },
  {
    key: "mug",
    handle: "daily-mood-club-mug",
    title: "Daily Mood Club Mug",
    collection: "Daily Mood Club",
    productType: "Mugs",
    tags: ["daily-mood-club", "mug", "personalized", "launch-2026"],
    descriptionHtml:
      "<p>Check in with your mood before the first sip. One side carries the Daily Mood Club masthead and mood meter, the other your membership card: pick today's mood from the list and add your name.</p>" +
      "<ul><li>11 oz ceramic two-tone mug, colored handle and inside</li><li>Choose a mood from six slogans and add a name up to 12 characters</li><li>Microwave and dishwasher safe (per supplier)</li><li>Printed and shipped from the US</li></ul>",
    optionName: "Color",
    price: "26.00",
    supplier: {
      productId: 2891,
      code: "8UBMSB",
      name: "11oz Personalized Two-Tone Mug | Ceramic (Made in USA)",
      url: pd(2891),
      method: "Thermal transfer (sublimation), full wrap",
      origin: "United States (Fremont, CA)",
      shipping: { method: "Express Shipping", cost: [5.54, 9.49], days: "4-7 business days" },
    },
    variants: [
      { options: ["Black"], sizeId: 39, colorId: 5, skuCode: "JSI85I", cost: 7.6, weightG: 330 },
      { options: ["Navy"], sizeId: 39, colorId: 103, skuCode: "OBKU2B", cost: 7.6, weightG: 330 },
    ],
    dpi: 500,
    areas: [{ id: "wrap", label: "Mug wrap", mm: A.MUG_AREA, viewId: 1, art: A.mugWrap }],
    zones: [
      zone({
        id: "mood",
        areaId: "wrap",
        label: "Today's mood",
        kind: "choice",
        options: ["Main character energy", "Powered by coffee", "Not a morning person", "Currently thriving", "Do not disturb", "One more episode"],
        placeholder: "Pick a mood",
        defaultValue: "Powered by coffee",
        required: false,
        font: "Bebas Neue",
        color: A.C.cobalt,
        box: A.frac(A.MUG_MOOD, A.MUG_AREA),
        maxSizePt: 34,
        minSizePt: 14,
      }),
      zone({
        id: "name",
        areaId: "wrap",
        label: "Your name",
        placeholder: "e.g. MAYA",
        maxLength: 12,
        font: "Bebas Neue",
        color: A.C.ink,
        box: A.frac(A.MUG_NAME, A.MUG_AREA),
        maxSizePt: 30,
        minSizePt: 12,
      }),
    ],
    status: "ready-for-review",
    notes: ["Handle position relative to the wrap is shown on the supplier template but not dimensioned: check the first proof in the PrintDoors designer."],
  },
  {
    key: "tumbler",
    handle: "stay-hydrated-club-tumbler",
    title: "Stay Hydrated Club Tumbler",
    collection: "Stay Hydrated Club",
    productType: "Drinkware",
    tags: ["stay-hydrated-club", "tumbler", "personalized", "launch-2026"],
    descriptionHtml:
      "<p>Meet Drip, the club's official reminder to sip. A full cobalt wrap with a refill tracker down the side and a member badge that prints your name.</p>" +
      "<ul><li>20 oz double-wall stainless steel, straight body, lid and straw</li><li>Keeps drinks hot or cold (vacuum insulated, per supplier)</li><li>Add your name up to 12 characters</li><li>Printed and shipped from the US</li></ul>",
    optionName: "Title",
    price: "34.00",
    supplier: {
      productId: 6796,
      code: "CFIXS4",
      name: "20oz Straight Tumbler with Straw | 304 Stainless Steel (Made in USA)",
      url: pd(6796),
      method: "UV printing (spray UV)",
      origin: "United States (Katy, TX)",
      shipping: { method: "Express Shipping", cost: [5.54, 11.1], days: "4-7 business days" },
    },
    variants: [{ options: ["Default Title"], sizeId: 39, colorId: 6, skuCode: "TQASDR", cost: 8.9, weightG: 310 }],
    dpi: 300,
    areas: [{ id: "wrap", label: "Tumbler wrap", mm: A.TUMBLER_AREA, viewId: 1, art: A.tumblerWrap }],
    zones: [
      zone({
        id: "name",
        areaId: "wrap",
        label: "Your name",
        placeholder: "e.g. JORDAN",
        maxLength: 12,
        font: "Bebas Neue",
        color: A.C.white,
        box: A.frac(A.TUMBLER_NAME, A.TUMBLER_AREA),
        maxSizePt: 44,
        minSizePt: 16,
      }),
    ],
    status: "ready-for-review",
    notes: ["Description says 'Single-sided Print' while the print area spans 231.5 mm (about the full circumference): confirm wrap vs. single side with PrintDoors."],
  },
  {
    key: "phone",
    handle: "pixel-playground-phone-case",
    title: "Pixel Playground Phone Case",
    collection: "Pixel Playground",
    productType: "Phone Cases",
    tags: ["pixel-playground", "phone-case", "personalized", "launch-2026"],
    descriptionHtml:
      "<p>Hearts, coins and a cloud or two, drawn pixel by pixel. The Player 1 plate at the bottom prints your name or initials.</p>" +
      "<ul><li>Silicone case for the iPhone 17 lineup</li><li>Add a name or initials up to 10 characters</li><li>Made to order</li></ul>",
    optionName: "Model",
    price: "29.00",
    supplier: {
      productId: 4239,
      code: "AYTZRN",
      name: "iPhone 17 Series Silicone Cases | Silicone",
      url: pd(4239),
      method: "UV printing (spray UV)",
      origin: "China",
      shipping: { method: "Standard shipping", cost: [5.61, 5.84], days: "10-20 business days" },
    },
    variants: [
      { options: ["iPhone 17"], sizeId: 1029, colorId: 5, skuCode: "4G3A78", cost: 3.0, weightG: 63 },
      { options: ["iPhone Air"], sizeId: 1030, colorId: 5, skuCode: "USVXQD", cost: 3.0, weightG: 62 },
      { options: ["iPhone 17 Pro"], sizeId: 1031, colorId: 5, skuCode: "MG3O8L", cost: 3.0, weightG: 64 },
      { options: ["iPhone 17 Pro Max"], sizeId: 1032, colorId: 5, skuCode: "UZA6V6", cost: 3.0, weightG: 72 },
    ],
    dpi: 500,
    areas: [{ id: "back", label: "Case back", mm: A.PHONE_AREA, viewId: 1, art: A.phoneBack }],
    zones: [
      zone({
        id: "name",
        areaId: "back",
        label: "Name or initials",
        placeholder: "e.g. ALEX",
        maxLength: 10,
        font: "Bebas Neue",
        color: A.C.white,
        box: A.frac(A.PHONE_NAME, A.PHONE_AREA),
        maxSizePt: 24,
        minSizePt: 10,
      }),
    ],
    status: "provisional",
    notes: [
      "The case is black silicone; whether PrintDoors prints a white underbase for the cobalt artwork is not stated.",
      "No public print template (camera cut-out position, safe zone) for this case. Artwork keeps the top-left 45 x 45 mm free and is built at the iPhone 17 aspect; other models differ by under 1%.",
    ],
  },
  {
    key: "airpods",
    handle: "tiny-sidekick-airpods-case",
    title: "Tiny Sidekick AirPods Case",
    collection: "Tiny Sidekick",
    productType: "Tech Accessories",
    tags: ["tiny-sidekick", "airpods-case", "personalized", "launch-2026"],
    descriptionHtml:
      "<p>Bloop is the smallest member of the crew and goes everywhere your AirPods do. Add your initials under the cloud.</p>" +
      "<ul><li>Clear flexible TPU cover for AirPods 1st and 2nd generation</li><li>Add initials up to 4 characters</li><li>Made to order</li></ul>",
    optionName: "Title",
    price: "19.00",
    supplier: {
      productId: 147,
      code: "Q8DEW7",
      name: "AirPods 1or2 wireless headphone cover | Plastic",
      url: pd(147),
      method: "UV printing (spray UV)",
      origin: "China",
      shipping: { method: "Standard shipping", cost: 5.29, days: "10-20 business days" },
    },
    variants: [{ options: ["Default Title"], sizeId: 39, colorId: 6, skuCode: "HDWXGG", cost: 1.8, weightG: 50 }],
    dpi: 500,
    areas: [{ id: "front", label: "Case front", mm: A.AIRPODS_AREA, viewId: 1, art: A.airpodsFront }],
    zones: [
      zone({
        id: "initials",
        areaId: "front",
        label: "Your initials",
        placeholder: "e.g. KO",
        maxLength: 4,
        font: "Bebas Neue",
        color: A.C.white,
        box: A.frac(A.AIRPODS_INITIALS, A.AIRPODS_AREA),
        maxSizePt: 18,
        minSizePt: 7,
      }),
    ],
    status: "provisional",
    notes: [
      "PrintDoors lists only an AirPods 1st/2nd generation cover. No AirPods 3, 4 or Pro option was found, which limits the market.",
      "Clear case: whether colors get a white underbase is not stated.",
    ],
  },
];

/** Template config for the customizer (artwork and mockup URLs filled in later). */
export function templateFor(p: LaunchProduct, urls: { artwork: Record<string, string>; mockup: Record<string, string>; box: Record<string, { x: number; y: number; width: number; height: number }> }): TemplateConfig {
  const base = defaultTemplateConfig();
  const raw: TemplateConfig = {
    ...base,
    enabled: true,
    dpi: p.dpi,
    requireDesign: true,
    text: { ...base.text, enabled: false, fonts: ["Bebas Neue"], colors: ["#111318"] },
    images: { ...base.images, enabled: false },
    areas: p.areas.map((a) => ({
      id: a.id,
      label: a.label,
      mockupUrl: urls.mockup[a.id] ?? "",
      artworkUrl: urls.artwork[a.id] ?? "",
      box: urls.box[a.id] ?? { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
      widthIn: Math.round((a.mm.w / 25.4) * 1000) / 1000,
      heightIn: Math.round((a.mm.h / 25.4) * 1000) / 1000,
    })),
    zones: p.zones,
  };
  // Same validation as the admin, so a launch template can't bypass the rules.
  const parsed = parseTemplateConfig(raw);
  if (!parsed.ok) throw new Error(`${p.key} template is invalid: ${JSON.stringify(parsed.errors)}`);
  return parsed.value;
}

export const mmToIn = (mm: number) => mm / 25.4;
export const pxAt = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);
