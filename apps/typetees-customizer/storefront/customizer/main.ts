// Typetees storefront customizer. Bundled into the theme app extension as
// assets/customizer.js (npm run build:storefront). Shares the schema and SVG
// renderer with the app, so the preview matches the print file.

import { FONT_CATALOG, fontByFamily } from "../../app/customizer/fonts";
import { areaHeightFor, renderLayers, renderMockupSvg, escapeXml, type ResolvedImage } from "../../app/customizer/render";
import {
  parseDesign,
  charLength,
  type DesignDocument,
  type ImageLayer,
  type Layer,
  type PrintArea,
  type TemplateConfig,
  type TextLayer,
  type UploadInfo,
} from "../../app/customizer/schema";
import { checkZoneValue, fitSizePt, normalizeZoneText, zoneLayer, type PersonalizationZone } from "../../app/customizer/zones";
import { effectiveCrop, imageDpi, isFullCrop } from "../../app/customizer/geometry";
import type { CanvasImage } from "../../app/customizer/canvas-render";
import { ApiError, createApi, type Api, type LoadedDesign } from "./api";
import { KitPreview } from "./live-preview";

type StorefrontConfig = TemplateConfig & { images: TemplateConfig["images"] & { accept?: string[] } };

interface Upload {
  url: string;
  width: number;
  height: number;
}

/** An image the shopper picked that isn't on the server yet (uploads in the background). */
interface PendingUpload {
  file: File;
  promise: Promise<void>;
  error: string | null;
}

/** Largest side the server accepts (images.server.ts MAX_SIDE). */
const MAX_IMAGE_SIDE = 12_000;
const MIN_CROP = 0.25;

interface Options {
  root: HTMLElement;
  config: StorefrontConfig;
  productId: string;
  variantId: string;
  variantImages: Record<string, string>;
  productImage: string;
  proxyBase: string;
  loggedIn: boolean;
  strings: Record<string, string>;
}

const VIEW_W = 1000;
const uid = () => Math.random().toString(36).slice(2, 10);
/** Placeholder upload id until the server's id arrives; matches the schema's upload id format. */
const localUploadId = () => `l${uid()}${uid()}`.slice(0, 17);
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const STORAGE_PREFIX = "typetees:design:";

// Static, trusted inline icons (24px grid, stroke = currentColor). Never interpolate user data here.
const ICONS = {
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M7 3v5h8M7 21v-7h10v7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  center: '<path d="M12 3v18M7 8h10M5 16h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
} as const;

function icon(name: keyof typeof ICONS) {
  const span = document.createElement("span");
  span.className = "tt-ico";
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

/** Button or label with a leading icon and a text label. */
function withIcon<T extends HTMLElement>(node: T, name: keyof typeof ICONS, label: string): T {
  const text = document.createElement("span");
  text.textContent = label;
  node.replaceChildren(icon(name), text);
  return node;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function shopifyImage(url: string, width: number) {
  if (!url) return url;
  try {
    const u = new URL(url, location.href);
    if (/cdn\.shopify\.com|\/cdn\/shop\//.test(u.href)) u.searchParams.set("width", String(width));
    return u.toString();
  } catch {
    return url;
  }
}

export class Customizer {
  private readonly api: Api;
  private readonly config: StorefrontConfig;
  private readonly root: HTMLElement;
  private readonly form: HTMLFormElement | null;
  private variantId: string;

  private doc: DesignDocument = { version: 1, areas: {} };
  private areaId: string;
  private selectedId: string | null = null;
  private uploads = new Map<string, Upload>();
  /** Local uploads still on their way to the server, by their placeholder id. */
  private pending = new Map<string, PendingUpload>();
  /** Same file picked twice -> same upload (by content hash). */
  private fileIds = new Map<string, string>();
  /** Realistic preview drawn in the browser (zone mode with a Studio mockup kit). */
  private kit: KitPreview | null = null;
  /** Zone mode: the kit download, started as soon as the customizer mounts. */
  private kitLoad: Promise<KitPreview | null> | null = null;
  /** Zone mode: product photo shown until the realistic preview is ready (instead of the flat wrap). */
  private poster: HTMLElement | null = null;
  private pendingTimer = 0;
  private kitCanvas: HTMLCanvasElement | null = null;
  private kitFrame = 0;
  private designId: string | null = null;
  // True once this design id may be on a cart line. Editing it after that saves
  // a new design, so the line keeps printing exactly what was added.
  private carted = false;
  private token: string | null = null;
  private savedSnapshot = "";
  private busy = false;
  private resubmitting = false;

  // DOM refs
  private stage!: HTMLDivElement;
  private mockup!: HTMLImageElement;
  private overlay!: SVGSVGElement;
  private previewBtn?: HTMLButtonElement;
  /** Live product photo with the personalization (zone mode, when available). */
  private live: { img: HTMLImageElement; status: HTMLElement; src: string; timer?: number; seq: number } | null = null;
  private tabs!: HTMLDivElement;
  private layerList!: HTMLUListElement;
  private props!: HTMLDivElement;
  private status!: HTMLParagraphElement;
  private errorBox!: HTMLDivElement;
  private addTextBtn!: HTMLButtonElement;
  private uploadInput!: HTMLInputElement;
  private uploadLabel!: HTMLLabelElement;
  private dialog!: HTMLDialogElement;
  private zoneErrors = new Map<string, HTMLElement>();
  private hiddenSummary!: HTMLInputElement;
  private hiddenId!: HTMLInputElement;

  constructor(private readonly opts: Options) {
    this.root = opts.root;
    this.config = opts.config;
    this.api = createApi(opts.proxyBase);
    this.variantId = opts.variantId;
    this.areaId = this.stageAreas[0]?.id ?? "";
    this.form = (this.root.closest("form") as HTMLFormElement | null) ?? this.findProductForm();
  }

  private t(key: string, fallback: string) {
    return this.opts.strings[key] || fallback;
  }

  private findProductForm() {
    // Sections often hold several /cart/add forms (installments banner, quick add).
    // Prefer the real add-to-cart form: data-type marker, then one with a submit button.
    const pick = (scope: ParentNode) => {
      const forms = [...scope.querySelectorAll<HTMLFormElement>('form[action*="/cart/add"]')];
      return (
        forms.find((f) => f.getAttribute("data-type") === "add-to-cart-form") ??
        forms.find((f) => f.querySelector('[type="submit"], button:not([type]), [name="add"]')) ??
        forms[0] ??
        null
      );
    };
    const section = this.root.closest("section, .shopify-section");
    return (section && pick(section)) ?? pick(document);
  }

  /** Areas the shopper can switch between. Locked templates show only areas that hold a zone. */
  private get stageAreas(): PrintArea[] {
    const zones = this.config.zones ?? [];
    if (!zones.length) return this.config.areas;
    const withZones = this.config.areas.filter((a) => zones.some((z) => z.areaId === a.id));
    return withZones.length ? withZones : this.config.areas;
  }

  private get area(): PrintArea {
    return this.config.areas.find((a) => a.id === this.areaId) ?? this.config.areas[0];
  }

  private layers(areaId = this.areaId): Layer[] {
    return (this.doc.areas[areaId] ??= []);
  }

  private get selected(): Layer | undefined {
    return this.layers().find((l) => l.id === this.selectedId);
  }

  private get dirty() {
    return JSON.stringify(this.doc) !== this.savedSnapshot;
  }

  private get layerCount() {
    if (this.zoneMode) return Object.keys(this.doc.fields ?? {}).length;
    return Object.values(this.doc.areas).reduce((n, ls) => n + ls.length, 0);
  }

  /** Locked artwork with predefined personalization zones. */
  private get zoneMode() {
    return (this.config.zones?.length ?? 0) > 0;
  }

  // -------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------

  mount() {
    this.root.classList.add("tt");
    this.root.innerHTML = "";
    this.loadFonts();
    this.buildDom();
    if (this.zoneMode) this.doc = { version: 1, areas: this.zoneLayers({}), fields: {} };
    this.bindForm();
    this.bindVariantChanges();
    this.renderAll();
    void this.resume();
  }

  private loadFonts() {
    const families = [...new Set([...this.config.text.fonts, ...(this.config.zones ?? []).map((z) => z.font)])];
    const css = families
      .map((family) => fontByFamily(family))
      .filter(Boolean)
      .map((f) => `@font-face{font-family:"${f!.family}";src:url("${this.api.fontUrl(f!.id)}") format("truetype");font-display:swap;}`)
      .join("");
    if (css && !document.getElementById("tt-fonts")) {
      const style = el("style", { id: "tt-fonts" });
      style.textContent = css;
      document.head.appendChild(style);
    }
    if ("fonts" in document) {
      Promise.all(families.map((f) => document.fonts.load(`32px "${f}"`).catch(() => null))).then(() => this.renderStage());
    }
  }

  private buildDom() {
    const r = this.root;
    r.classList.add("tt--layout");

    // Left (or top on narrow screens): print area tabs and the live product preview.
    const stageCol = el("div", { class: "tt-col tt-col--stage" });
    this.tabs = el("div", { class: "tt-tabs tt-area-tabs", role: "tablist", "aria-label": this.t("areas", "Print areas") });
    if (this.stageAreas.length > 1) stageCol.appendChild(this.tabs);

    this.stage = el("div", { class: "tt-stage" });
    this.mockup = el("img", { class: "tt-stage__photo", alt: "", draggable: "false" });
    this.mockup.addEventListener("load", () => this.stage.classList.add("is-loaded"));
    this.overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.overlay.setAttribute("class", "tt-stage__print");
    this.overlay.setAttribute("role", "img");
    this.stage.append(this.mockup, this.overlay);
    stageCol.appendChild(this.stage);
    if (this.zoneMode) {
      this.showPoster();
      void this.setupLiveStage();
    }
    if (!this.zoneMode) stageCol.appendChild(el("p", { class: "tt-stage__hint" }, this.t("drag_hint", "Drag to move. Select a layer to edit it.")));
    r.appendChild(stageCol);
    if (!this.zoneMode) this.bindDrag();

    // Right (or below): tools, layers, properties and actions.
    const panel = el("div", { class: "tt-col tt-col--panel" });
    if (this.zoneMode) this.buildZoneFields(panel);

    const tools = el("div", { class: "tt-tools", role: "group", "aria-label": this.t("tools", "Add to your design") });
    this.addTextBtn = withIcon(el("button", { type: "button", class: "tt-tool" }), "text", this.t("add_text", "Add text"));
    this.addTextBtn.addEventListener("click", () => this.addText());
    if (this.config.text.enabled) tools.appendChild(this.addTextBtn);

    const inputId = `tt-upload-${uid()}`;
    this.uploadInput = el("input", { type: "file", id: inputId, class: "tt-visually-hidden", accept: (this.config.images.accept ?? ["image/png", "image/jpeg", "image/webp"]).join(",") });
    this.uploadLabel = withIcon(el("label", { for: inputId, class: "tt-tool" }), "image", this.t("upload", "Upload image"));
    this.uploadInput.addEventListener("change", () => {
      const file = this.uploadInput.files?.[0];
      this.uploadInput.value = "";
      if (file) void this.uploadImage(file);
    });
    if (this.config.images.enabled) tools.append(this.uploadInput, this.uploadLabel);
    this.layerList = el("ul", { class: "tt-layers", "aria-label": this.t("layers", "Layers") });
    this.props = el("div", { class: "tt-props" });
    if (!this.zoneMode) {
      panel.appendChild(tools);
      const layersHead = el("div", { class: "tt-panel-head" });
      layersHead.appendChild(el("h3", { class: "tt-panel-title" }, this.t("layers", "Layers")));
      panel.appendChild(layersHead);
      panel.appendChild(this.layerList);
      panel.appendChild(this.props);
    }

    this.errorBox = el("div", { class: "tt-error tt-notice tt-notice--error", role: "alert", hidden: "" });
    panel.appendChild(this.errorBox);

    const actions = el("div", { class: "tt-actions" });
    const previewBtn = withIcon(el("button", { type: "button", class: "tt-btn tt-btn--secondary tt-btn--small" }), "eye", this.t("preview", "Preview"));
    previewBtn.addEventListener("click", () => this.openPreview());
    this.previewBtn = previewBtn;
    actions.appendChild(previewBtn);

    const saveBtn = withIcon(el("button", { type: "button", class: "tt-btn tt-btn--secondary tt-btn--small" }), "save", this.t("save", "Save design"));
    saveBtn.addEventListener("click", () => void this.save().then((ok) => ok && this.setStatus(this.opts.loggedIn ? this.t("saved_account", "Saved to your account.") : this.t("saved_device", "Saved. It'll be here when you come back on this device."))));
    actions.appendChild(saveBtn);

    if (this.opts.loggedIn) {
      const mine = withIcon(el("button", { type: "button", class: "tt-btn tt-btn--ghost tt-btn--small" }), "folder", this.t("my_designs", "My designs"));
      mine.addEventListener("click", () => void this.openMyDesigns());
      actions.appendChild(mine);
    }
    panel.appendChild(actions);

    this.status = el("p", { class: "tt-status", "aria-live": "polite" });
    panel.appendChild(this.status);
    r.appendChild(panel);

    this.dialog = el("dialog", { class: "tt-dialog tt-modal", "aria-label": this.t("preview", "Preview") });
    r.appendChild(this.dialog);

    // Cart line properties. Disabled until a design is saved, so nothing stale is submitted.
    this.hiddenSummary = el("input", { type: "hidden", name: "properties[Design]", disabled: "" });
    this.hiddenId = el("input", { type: "hidden", name: "properties[_design_id]", disabled: "" });
    if (this.form && !this.root.closest("form")) {
      // Read the attribute, not form.id: a field named "id" (the variant input) shadows it.
      let formId = this.form.getAttribute("id");
      if (!formId) this.form.setAttribute("id", (formId = `tt-form-${uid()}`));
      this.hiddenSummary.setAttribute("form", formId);
      this.hiddenId.setAttribute("form", formId);
    }
    r.append(this.hiddenSummary, this.hiddenId);
  }

  // -------------------------------------------------------------------------
  // Personalization zones (locked artwork)
  // -------------------------------------------------------------------------

  private buildZoneFields(panel: HTMLElement) {
    const wrap = el("div", { class: "tt-zones", role: "group", "aria-label": this.t("personalize", "Personalize") });
    wrap.appendChild(el("h3", { class: "tt-panel-title" }, this.t("personalize", "Personalize")));
    wrap.appendChild(el("p", { class: "tt-zones__note" }, this.t("zones_note", "The artwork is fixed. Add your personal touch below.")));
    for (const zone of this.config.zones) {
      const id = `tt-z-${zone.id}-${uid()}`;
      const field = el("div", { class: "tt-field tt-zone" });
      const label = el("label", { for: id }, zone.required ? zone.label : `${zone.label} ${this.t("optional", "(optional)")}`);
      const error = el("small", { class: "tt-zone__error", "aria-live": "polite" });
      this.zoneErrors.set(zone.id, error);
      let control: HTMLInputElement | HTMLSelectElement;
      if (zone.kind === "choice") {
        const select = el("select", { id });
        select.appendChild(el("option", { value: "" }, zone.placeholder || this.t("choose", "Choose one")));
        for (const o of zone.options) select.appendChild(el("option", { value: o }, o));
        select.addEventListener("change", () => this.setField(zone, select.value));
        control = select;
        field.append(label, control, error);
      } else {
        const input = el("input", {
          id,
          type: "text",
          autocomplete: "off",
          spellcheck: "false",
          maxlength: String(zone.maxLength),
          placeholder: zone.placeholder,
          "data-zone": zone.id,
        });
        if (zone.uppercase) input.style.textTransform = "uppercase";
        const counter = el("small", { class: "tt-counter" }, `0/${zone.maxLength}`);
        input.addEventListener("input", () => {
          counter.textContent = `${[...input.value].length}/${zone.maxLength}`;
          this.setField(zone, input.value);
        });
        control = input;
        field.append(label, control, counter, error);
      }
      control.dataset.zone = zone.id;
      wrap.appendChild(field);
    }
    panel.appendChild(wrap);
  }

  private setField(zone: PersonalizationZone, raw: string) {
    const value = zone.kind === "choice" ? raw.trim() : normalizeZoneText(zone, raw);
    const fields = { ...(this.doc.fields ?? {}) };
    if (value) fields[zone.id] = value;
    else delete fields[zone.id];
    this.doc = { version: 1, areas: this.zoneLayers(fields), fields };
    this.clearError();
    this.markUnsaved();
    this.renderStage();
    this.renderTabs();
  }

  /** Builds preview layers, skipping values that can't print (shown as field errors). */
  private zoneLayers(fields: Record<string, string>) {
    const areas: DesignDocument["areas"] = {};
    for (const zone of this.config.zones) {
      const area = this.config.areas.find((a) => a.id === zone.areaId);
      if (!area) continue;
      const value = fields[zone.id] ?? "";
      const problem = value ? checkZoneValue(zone, value, area) : null;
      const err = this.zoneErrors.get(zone.id);
      if (err) err.textContent = problem ?? "";
      const printed = problem ? "" : value || normalizeZoneText(zone, zone.defaultValue);
      if (!printed) continue;
      (areas[area.id] ??= []).push(zoneLayer(zone, printed, area, fitSizePt(zone, printed, area) || zone.minSizePt));
    }
    return areas;
  }

  private fillZoneInputs() {
    for (const zone of this.config.zones) {
      const control = this.root.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-zone="${zone.id}"]`);
      if (control) control.value = this.doc.fields?.[zone.id] ?? "";
    }
  }

  private artworkFor(area: PrintArea): ResolvedImage | null {
    return area.artworkUrl ? { href: shopifyImage(area.artworkUrl, 1600), width: 1000, height: 1000 } : null;
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private renderAll() {
    this.renderTabs();
    this.renderStage();
    this.renderLayerList();
    this.renderProps();
    this.updateToolbar();
  }

  private renderTabs() {
    this.tabs.innerHTML = "";
    for (const area of this.stageAreas) {
      const count = this.layers(area.id).length;
      const b = el("button", { type: "button", role: "tab", class: "tt-tab", "aria-selected": String(area.id === this.areaId) }, area.label);
      if (count) b.appendChild(el("span", { class: "tt-tab__count tt-count", "aria-label": `${count} layers` }, String(count)));
      b.addEventListener("click", () => {
        this.areaId = area.id;
        this.selectedId = null;
        this.renderAll();
      });
      this.tabs.appendChild(b);
    }
  }

  private mockupUrl(area: PrintArea) {
    return area.mockupUrl || this.opts.variantImages[this.variantId] || this.opts.productImage || "";
  }

  private resolveImage = (id: string): ResolvedImage | null => {
    const u = this.uploads.get(id);
    return u ? { href: u.url, width: u.width, height: u.height } : null;
  };

  private renderStage() {
    const area = this.area;
    if (!area) return;
    this.scheduleLive();
    const url = this.mockupUrl(area);
    const src = shopifyImage(url, 1200);
    if (src && this.mockup.getAttribute("src") !== src) {
      this.stage.classList.remove("is-loaded");
      this.mockup.src = src;
    }
    this.stage.classList.toggle("has-photo", Boolean(src));

    const H = areaHeightFor(area, VIEW_W);
    const o = this.overlay;
    o.setAttribute("viewBox", `0 0 ${VIEW_W} ${H}`);
    o.style.left = `${area.box.x * 100}%`;
    o.style.top = `${area.box.y * 100}%`;
    o.style.width = `${area.box.width * 100}%`;
    o.style.aspectRatio = `${area.widthIn} / ${area.heightIn}`;
    o.setAttribute("aria-label", `${area.label}: ${this.layers().length} layers`);
    o.innerHTML = renderLayers(area, this.layers(), {
      width: VIEW_W,
      resolveImage: this.resolveImage,
      guides: !this.zoneMode,
      idPrefix: `tt${area.id}`,
      artwork: this.artworkFor(area),
    });

    const sel = this.selectedId ? (o.querySelector(`[data-layer=${JSON.stringify(this.selectedId)}]`) as SVGGraphicsElement | null) : null;
    if (sel) {
      try {
        const b = sel.getBBox();
        const layer = this.selected;
        const rot = layer?.rotation ? ` transform="rotate(${layer.rotation} ${layer.x * VIEW_W} ${layer.y * H})"` : "";
        o.insertAdjacentHTML(
          "beforeend",
          `<rect class="tt-selection" x="${b.x - 6}" y="${b.y - 6}" width="${b.width + 12}" height="${b.height + 12}"${rot}/>`,
        );
      } catch {
        // getBBox fails while hidden; selection outline is cosmetic.
      }
    }
  }

  /**
   * Zone mode: while the realistic preview loads, the stage shows the
   * product's own photo (the Studio mockup Shopify already serves) rather
   * than the flat print wrap. The flat wrap only appears if no realistic
   * preview turns up, so shoppers never see it swap to the photo.
   */
  private showPoster() {
    const poster = el("div", { class: "tt-stage__poster" });
    const src = this.opts.variantImages[this.variantId] || this.opts.productImage || "";
    if (src) poster.appendChild(el("img", { class: "tt-stage__poster-img", src, alt: "", decoding: "async", fetchpriority: "high" }));
    poster.appendChild(el("p", { class: "tt-stage__poster-status", role: "status", "aria-live": "polite" }, this.t("mockup_loading", "Loading your preview…")));
    this.poster = poster;
    this.stage.classList.add("is-pending");
    this.stage.appendChild(poster);
    // Never leave the shopper without a design preview.
    this.pendingTimer = window.setTimeout(() => this.endPending(), 12000);
  }

  /** The realistic preview is showing, or won't: drop the poster. */
  private endPending() {
    window.clearTimeout(this.pendingTimer);
    this.stage.classList.remove("is-pending");
    this.poster?.remove();
    this.poster = null;
  }

  /**
   * Zone mode: show the product photo, turned to the personalized side, in
   * place of the flat wrap. Drawn in the browser from the mockup kit when it
   * is available, otherwise re-rendered on the server after each pause in typing.
   */
  private async setupLiveStage() {
    // The kit and the availability check download in parallel.
    this.kitLoad = KitPreview.load({ proxyBase: this.opts.proxyBase, productId: this.opts.productId, variantId: this.variantId, areas: this.config.areas }).catch(() => null);
    const { available } = await this.realistic();
    if (!available || this.live) return this.endPending();
    // The stage itself is the realistic preview, so the Preview button goes.
    if (this.previewBtn) this.previewBtn.hidden = true;
    if (await this.setupKitStage()) return;
    const img = el("img", { class: "tt-stage__live", alt: this.t("mockup_live_alt", "Your mug with your personalization"), decoding: "async" });
    const status = el("p", { class: "tt-stage__updating", role: "status", "aria-live": "polite" });
    this.stage.append(img, status);
    this.live = { img, status, src: "", seq: 0 };
    this.scheduleLive(0);
  }

  /**
   * Browser-rendered realistic stage: the kit is downloaded once, then every
   * edit is drawn locally (no server render per keystroke). Returns false when
   * the kit isn't available, so the caller uses server-rendered photos.
   */
  private async setupKitStage() {
    const kit = await this.kitLoad;
    if (!kit || this.live || this.kit) return false;
    this.kit = kit;
    // The shopper may have picked another colour while the kit downloaded.
    void kit.setVariant(this.variantId).then(() => this.drawKit(), () => undefined);
    const c = el("canvas", { class: "tt-stage__live", role: "img", "aria-label": this.t("mockup_live_alt", "Your mug with your personalization") });
    this.kitCanvas = c;
    this.stage.append(c);
    this.drawKit(true);
    this.stage.classList.add("is-live");
    this.endPending();
    return true;
  }

  /** Redraws the browser-rendered stage, at most once per animation frame. */
  private drawKit(now = false) {
    const kit = this.kit;
    const target = this.kitCanvas;
    if (!kit || !target) return;
    const draw = () => {
      this.kitFrame = 0;
      const ms = kit.render(0, this.layers(kit.manifest.area.id), this.canvasImage, target);
      this.root.dataset.ttPreviewMs = ms.toFixed(1);
    };
    if (now) return draw();
    if (!this.kitFrame) this.kitFrame = requestAnimationFrame(draw);
  }

  private canvasImage = (): CanvasImage | null => null;

  private scheduleLive(delay = 650) {
    if (this.kit) return this.drawKit();
    const live = this.live;
    if (!live) return;
    window.clearTimeout(live.timer);
    live.timer = window.setTimeout(() => {
      const url = `${this.realisticUrl(0)}&draft=1`;
      if (url === live.src) return;
      const seq = ++live.seq;
      live.status.textContent = this.t("mockup_updating", "Updating preview…");
      this.stage.classList.add("is-updating");
      const next = new Image();
      next.decoding = "async";
      next.onload = () => {
        if (seq !== live.seq) return;
        live.img.src = url;
        live.src = url;
        this.stage.classList.add("is-live");
        this.endPending();
        this.stage.classList.remove("is-updating");
        live.status.textContent = "";
      };
      next.onerror = () => {
        if (seq !== live.seq) return;
        this.endPending();
        this.stage.classList.remove("is-updating");
        live.status.textContent = "";
      };
      next.src = url;
    }, delay);
  }

  private renderLayerList() {
    const list = this.layerList;
    list.innerHTML = "";
    const layers = this.layers();
    if (!layers.length) {
      list.appendChild(el("li", { class: "tt-layers__empty" }, this.emptyHint()));
      return;
    }
    layers.forEach((layer, i) => {
      const li = el("li", { class: "tt-layer" + (layer.id === this.selectedId ? " is-selected" : "") });
      const name = layer.type === "text" ? `“${layer.text.split("\n")[0].slice(0, 24) || "…"}”` : this.t("image", "Image");
      const pick = el("button", { type: "button", class: "tt-layer__pick", "aria-pressed": String(layer.id === this.selectedId) }, name);
      pick.prepend(icon(layer.type === "text" ? "text" : "image"));
      pick.addEventListener("click", () => this.select(layer.id));
      const up = el("button", { type: "button", class: "tt-icon tt-icon-btn", "aria-label": this.t("forward", "Bring forward"), title: this.t("forward", "Bring forward") });
      up.appendChild(icon("up"));
      up.disabled = i === layers.length - 1;
      up.addEventListener("click", () => this.reorder(i, i + 1));
      const down = el("button", { type: "button", class: "tt-icon tt-icon-btn", "aria-label": this.t("backward", "Send backward"), title: this.t("backward", "Send backward") });
      down.appendChild(icon("down"));
      down.disabled = i === 0;
      down.addEventListener("click", () => this.reorder(i, i - 1));
      const del = el("button", { type: "button", class: "tt-icon tt-icon-btn tt-icon-btn--danger", "aria-label": this.t("remove", "Remove"), title: this.t("remove", "Remove") });
      del.appendChild(icon("trash"));
      del.addEventListener("click", () => this.removeLayer(layer.id));
      li.append(pick, up, down, del);
      list.appendChild(li);
    });
  }

  private emptyHint() {
    const t = this.config.text.enabled;
    const i = this.config.images.enabled;
    const what = t && i ? this.t("hint_both", "Add text or upload an image") : t ? this.t("hint_text", "Add your text") : this.t("hint_image", "Upload an image");
    return `${what} — ${this.area.label}`;
  }

  private updateToolbar() {
    const layers = this.layers();
    const texts = layers.filter((l) => l.type === "text").length;
    const imgs = layers.filter((l) => l.type === "image").length;
    this.addTextBtn.disabled = this.busy || texts >= this.config.text.maxLayersPerArea;
    const imgFull = imgs >= this.config.images.maxLayersPerArea;
    this.uploadInput.disabled = this.busy || imgFull;
    this.uploadLabel.classList.toggle("is-disabled", this.busy || imgFull);
    this.root.classList.toggle("is-busy", this.busy);
  }

  private renderProps() {
    const p = this.props;
    p.innerHTML = "";
    const layer = this.selected;
    if (!layer) return;
    if (layer.type === "text") this.textProps(layer);
    else this.imageProps(layer);
  }

  private field(label: string, control: HTMLElement, extra?: HTMLElement) {
    const id = control.id || `tt-f-${uid()}`;
    control.id = id;
    const wrap = el("div", { class: "tt-field" });
    wrap.append(el("label", { for: id }, label), control);
    if (extra) wrap.appendChild(extra);
    this.props.appendChild(wrap);
    return wrap;
  }

  private range(min: number, max: number, step: number, value: number, onInput: (v: number) => void, unit = "") {
    const input = el("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(value) });
    const out = el("output", {}, `${Math.round(value)}${unit}`);
    input.addEventListener("input", () => {
      const v = Number(input.value);
      out.textContent = `${Math.round(v)}${unit}`;
      onInput(v);
    });
    return { input, out };
  }

  private textProps(layer: TextLayer) {
    const rules = this.config.text;
    const ta = el("textarea", { rows: String(Math.min(rules.maxLines, 3)), autocomplete: "off", spellcheck: "false" });
    ta.value = layer.text;
    const counter = el("small", { class: "tt-counter" });
    const updateCounter = () => {
      const n = charLength(ta.value.replace(/\n/g, ""));
      counter.textContent = `${n}/${rules.maxLength}`;
      counter.classList.toggle("is-over", n > rules.maxLength || ta.value.split("\n").length > rules.maxLines);
    };
    updateCounter();
    ta.addEventListener("input", () => {
      layer.text = ta.value;
      updateCounter();
      this.changed(false);
    });
    this.field(this.t("text", "Text"), ta, counter);

    const font = el("select");
    for (const f of rules.fonts) {
      const o = el("option", { value: f }, f);
      o.style.fontFamily = `"${f}"`;
      if (f === layer.font) o.selected = true;
      font.appendChild(o);
    }
    font.style.fontFamily = `"${layer.font}"`;
    font.addEventListener("change", () => {
      layer.font = font.value;
      font.style.fontFamily = `"${font.value}"`;
      this.changed(false);
    });
    this.field(this.t("font", "Font"), font);

    const colors = el("div", { class: "tt-swatches", role: "radiogroup", "aria-label": this.t("color", "Color") });
    const name = `tt-color-${uid()}`;
    for (const c of rules.colors) {
      const lab = el("label", { class: "tt-swatch", title: c });
      lab.style.setProperty("--swatch", c);
      const r = el("input", { type: "radio", name, value: c, "aria-label": c });
      r.checked = layer.color === c;
      r.addEventListener("change", () => {
        layer.color = c;
        this.changed(false);
      });
      lab.appendChild(r);
      colors.appendChild(lab);
    }
    if (rules.allowCustomColor) {
      const custom = el("input", { type: "color", value: layer.color.toLowerCase(), "aria-label": this.t("custom_color", "Custom color"), class: "tt-color-input" });
      custom.addEventListener("input", () => {
        layer.color = custom.value.toUpperCase();
        colors.querySelectorAll<HTMLInputElement>("input[type=radio]").forEach((r) => (r.checked = false));
        this.changed(false);
      });
      colors.appendChild(custom);
    }
    const colorWrap = el("div", { class: "tt-field" });
    colorWrap.append(el("span", { class: "tt-label" }, this.t("color", "Color")), colors);
    this.props.appendChild(colorWrap);

    const size = this.range(rules.minSizePt, rules.maxSizePt, 1, layer.sizePt, (v) => {
      layer.sizePt = v;
      this.changed(false);
    }, " pt");
    this.field(this.t("size", "Size"), size.input, size.out);

    const align = el("div", { class: "tt-segmented", role: "group", "aria-label": this.t("align", "Alignment") });
    (["left", "center", "right"] as const).forEach((a) => {
      const b = el("button", { type: "button", "aria-pressed": String(layer.align === a) }, { left: "⟸", center: "≡", right: "⟹" }[a]);
      b.setAttribute("aria-label", a);
      b.title = a;
      b.addEventListener("click", () => {
        layer.align = a;
        align.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        this.changed(false);
      });
      align.appendChild(b);
    });
    const alignWrap = el("div", { class: "tt-field" });
    alignWrap.append(el("span", { class: "tt-label" }, this.t("align", "Alignment")), align);
    this.props.appendChild(alignWrap);

    this.commonProps(layer);
  }

  private imageProps(layer: ImageLayer) {
    const quality = el("p", { class: "tt-quality" });
    const updateQuality = () => {
      const upload = this.uploads.get(layer.uploadId);
      if (!upload) return;
      const dpi = imageDpi(layer, upload.width, this.area.widthIn);
      const min = this.config.images.minDpi;
      const level = min > 0 && dpi < min ? "low" : dpi >= Math.max(min, 150) * 1.5 ? "great" : "ok";
      quality.dataset.level = level;
      quality.textContent =
        level === "low"
          ? this.t("quality_low", "Too small to print sharply at this size. Make it smaller or use a larger image.")
          : level === "great"
            ? this.t("quality_great", "Great print quality")
            : this.t("quality_ok", "Good print quality");
    };
    updateQuality();
    const size = this.range(5, 100, 1, layer.width * 100, (v) => {
      layer.width = v / 100;
      updateQuality();
      this.changed(false);
    }, "%");
    this.field(this.t("size", "Size"), size.input, size.out);

    // Crop: zoom into the original and pan. The original upload is never changed;
    // the crop is saved with the design and applied to the print file.
    const crop = effectiveCrop(layer.crop);
    const zoomOf = (c: typeof crop) => Math.round(100 / c.width);
    const panOf = (pos: number, side: number) => (side >= 1 ? 50 : Math.round((pos / (1 - side)) * 100));
    let panX = panOf(crop.x, crop.width), panY = panOf(crop.y, crop.height);
    let zoom = zoomOf(crop);
    const apply = () => {
      const side = clamp(100 / zoom, MIN_CROP, 1);
      const next = { x: (1 - side) * (panX / 100), y: (1 - side) * (panY / 100), width: side, height: side };
      layer.crop = isFullCrop(next) || side >= 1 ? undefined : next;
      panXr.input.disabled = panYr.input.disabled = side >= 1;
      updateQuality();
      this.changed(false);
    };
    const zoomR = this.range(100, Math.round(100 / MIN_CROP), 5, zoom, (v) => ((zoom = v), apply()), "%");
    const panXr = this.range(0, 100, 1, panX, (v) => ((panX = v), apply()), "%");
    const panYr = this.range(0, 100, 1, panY, (v) => ((panY = v), apply()), "%");
    panXr.input.disabled = panYr.input.disabled = zoom <= 100;
    this.field(this.t("crop_zoom", "Crop zoom"), zoomR.input, zoomR.out);
    this.field(this.t("crop_x", "Crop left–right"), panXr.input, panXr.out);
    this.field(this.t("crop_y", "Crop top–bottom"), panYr.input, panYr.out);
    this.props.appendChild(quality);
    this.commonProps(layer);
  }

  private commonProps(layer: Layer) {
    const rot = this.range(-180, 180, 1, layer.rotation, (v) => {
      layer.rotation = Math.abs(v) < 3 ? 0 : v;
      this.changed(false);
    }, "°");
    this.field(this.t("rotate", "Rotate"), rot.input, rot.out);

    const row = el("div", { class: "tt-row" });
    const center = withIcon(el("button", { type: "button", class: "tt-btn tt-btn--small tt-btn--secondary" }), "center", this.t("center", "Center"));
    center.addEventListener("click", () => {
      layer.x = 0.5;
      this.changed(false);
    });
    const remove = withIcon(el("button", { type: "button", class: "tt-btn tt-btn--small tt-btn--danger" }), "trash", this.t("remove", "Remove"));
    remove.addEventListener("click", () => this.removeLayer(layer.id));
    row.append(center, remove);
    this.props.appendChild(row);
  }

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------

  /** Re-render after a change. `structural` also rebuilds lists and props. */
  private changed(structural: boolean) {
    this.clearError();
    this.markUnsaved();
    this.renderStage();
    if (structural) {
      this.renderTabs();
      this.renderLayerList();
      this.renderProps();
      this.updateToolbar();
    } else {
      // Keep layer names in sync without stealing focus from inputs.
      this.layerList.querySelectorAll<HTMLButtonElement>(".tt-layer__pick").forEach((b, i) => {
        const l = this.layers()[i];
        if (l?.type === "text") b.textContent = `“${l.text.split("\n")[0].slice(0, 24) || "…"}”`;
      });
    }
  }

  private select(id: string | null) {
    this.selectedId = id;
    this.renderStage();
    this.renderLayerList();
    this.renderProps();
  }

  private addText() {
    const rules = this.config.text;
    const layer: TextLayer = {
      id: uid(),
      type: "text",
      text: this.t("default_text", "Your text"),
      font: rules.fonts[0],
      color: rules.colors[0] ?? "#000000",
      sizePt: Math.round(clamp((rules.minSizePt + rules.maxSizePt) / 3, rules.minSizePt, rules.maxSizePt)),
      align: "center",
      x: 0.5,
      y: clamp(0.3 + 0.15 * this.layers().filter((l) => l.type === "text").length, 0.1, 0.9),
      rotation: 0,
    };
    this.layers().push(layer);
    this.selectedId = layer.id;
    this.changed(true);
    this.props.querySelector("textarea")?.select();
  }

  /**
   * Adds an image right away from the shopper's device (object URL, no
   * network), then uploads the original in the background. Saving waits for
   * the upload; the server validates and normalizes it as before.
   */
  private async uploadImage(file: File) {
    const rules = this.config.images;
    if (file.size > rules.maxFileMb * 1024 * 1024) {
      this.showError(this.t("too_large", `That file is larger than ${rules.maxFileMb} MB.`));
      return;
    }
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      this.showError(this.t("bad_type", "Upload a PNG, JPEG or WebP image."));
      return;
    }
    let width = 0, height = 0;
    try {
      // Decodes off the main thread and applies the photo's orientation, like the server does.
      const bmp = await createImageBitmap(file);
      width = bmp.width;
      height = bmp.height;
      bmp.close?.();
    } catch {
      this.showError(this.t("bad_image", "We couldn't read that image. Upload a PNG, JPEG or WebP image."));
      return;
    }
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
      this.showError(this.t("too_big_px", `Images can be at most ${MAX_IMAGE_SIDE}px on each side.`));
      return;
    }

    const key = await fileKey(file);
    let id = this.fileIds.get(key);
    if (!id || !this.uploads.has(id)) {
      id = localUploadId();
      this.uploads.set(id, { url: URL.createObjectURL(file), width, height });
      this.fileIds.set(key, id);
      this.startUpload(id, file);
    }
    const upload = this.uploads.get(id)!;
    const area = this.area;
    const target = rules.minDpi > 0 ? upload.width / (rules.minDpi * area.widthIn) : 0.6;
    const layer: ImageLayer = { id: uid(), type: "image", uploadId: id, x: 0.5, y: 0.4, width: clamp(Math.min(0.6, target), 0.05, 1), rotation: 0 };
    this.layers().push(layer);
    this.selectedId = layer.id;
    this.setStatus(this.pending.has(id) ? this.t("uploading_bg", "Image added. Uploading it in the background…") : this.t("uploaded", "Image added."));
    this.changed(true);
  }

  /** Uploads the original file; when done, layers switch to the server's upload id. */
  private startUpload(localId: string, file: File) {
    const entry: PendingUpload = { file, error: null, promise: Promise.resolve() };
    entry.promise = this.api.upload(file, this.opts.productId).then(
      (res) => {
        const local = this.uploads.get(localId);
        // Keep showing the local copy (already decoded); the server's size wins.
        this.uploads.set(res.uploadId, { url: local?.url ?? res.url, width: res.width, height: res.height });
        for (const layers of Object.values(this.doc.areas)) for (const l of layers) if (l.type === "image" && l.uploadId === localId) l.uploadId = res.uploadId;
        for (const [k, v] of this.fileIds) if (v === localId) this.fileIds.set(k, res.uploadId);
        this.pending.delete(localId);
        if (!this.busy && this.status.textContent === this.t("uploading_bg", "Image added. Uploading it in the background…")) this.setStatus(this.t("uploaded", "Image added."));
        this.renderProps();
      },
      (err) => {
        entry.error = (err as Error).message || this.t("upload_failed", "The image upload failed.");
        if (!this.busy) this.setStatus(this.t("upload_retry", "The image didn't upload yet. We'll try again when you save."));
      },
    );
    this.pending.set(localId, entry);
  }

  /** Waits for background uploads (retrying failed ones once). Returns error messages. */
  private async flushUploads(): Promise<string[]> {
    const used = new Set<string>();
    for (const layers of Object.values(this.doc.areas)) for (const l of layers) if (l.type === "image") used.add(l.uploadId);
    for (const [id, p] of [...this.pending]) {
      if (!used.has(id)) continue;
      if (p.error) this.startUpload(id, p.file);
    }
    const waiting = [...this.pending].filter(([id]) => used.has(id));
    if (!waiting.length) return [];
    this.setStatus(this.t("uploading", "Uploading…"));
    await Promise.all(waiting.map(([, p]) => p.promise));
    return [...this.pending]
      .filter(([id]) => used.has(id))
      .map(([, p]) => `${this.t("upload_failed", "The image upload failed.")} ${p.error ?? ""}`.trim());
  }

  private removeLayer(id: string) {
    this.doc.areas[this.areaId] = this.layers().filter((l) => l.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.changed(true);
  }

  private reorder(from: number, to: number) {
    const layers = this.layers();
    if (to < 0 || to >= layers.length) return;
    const [l] = layers.splice(from, 1);
    layers.splice(to, 0, l);
    this.changed(true);
  }

  private bindDrag() {
    let drag: { id: string; startX: number; startY: number; x: number; y: number; rect: DOMRect } | null = null;
    this.overlay.addEventListener("pointerdown", (e) => {
      const target = (e.target as Element).closest("[data-layer]");
      if (!target) {
        if (this.selectedId) this.select(null);
        return;
      }
      const id = target.getAttribute("data-layer")!;
      const layer = this.layers().find((l) => l.id === id);
      if (!layer) return;
      e.preventDefault();
      if (this.selectedId !== id) this.select(id);
      this.overlay.setPointerCapture(e.pointerId);
      drag = { id, startX: e.clientX, startY: e.clientY, x: layer.x, y: layer.y, rect: this.overlay.getBoundingClientRect() };
    });
    this.overlay.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const layer = this.layers().find((l) => l.id === drag!.id);
      if (!layer) return;
      layer.x = clamp(drag.x + (e.clientX - drag.startX) / drag.rect.width, 0, 1);
      layer.y = clamp(drag.y + (e.clientY - drag.startY) / drag.rect.height, 0, 1);
      // Snap to center lines.
      if (Math.abs(layer.x - 0.5) < 0.015) layer.x = 0.5;
      if (Math.abs(layer.y - 0.5) < 0.015) layer.y = 0.5;
      this.markUnsaved();
      this.renderStage();
    });
    const end = () => {
      drag = null;
    };
    this.overlay.addEventListener("pointerup", end);
    this.overlay.addEventListener("pointercancel", end);

    // Keyboard nudging for the selected layer.
    this.stage.tabIndex = 0;
    this.stage.setAttribute("aria-label", this.t("stage_help", "Design area. Select a layer, then use arrow keys to move it."));
    this.stage.addEventListener("keydown", (e) => {
      const layer = this.selected;
      if (!layer) return;
      const step = e.shiftKey ? 0.05 : 0.01;
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) {
        e.preventDefault();
        layer.x = clamp(layer.x + moves[e.key][0], 0, 1);
        layer.y = clamp(layer.y + moves[e.key][1], 0, 1);
        this.changed(false);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        this.removeLayer(layer.id);
      }
    });
  }

  // -------------------------------------------------------------------------
  // Preview
  // -------------------------------------------------------------------------

  /** Whether the app can draw this product's personalization on a real product photo. */
  private realisticInfo?: Promise<{ available: boolean; images: number }>;

  private realistic() {
    const none = { available: false, images: 0 };
    if (!this.zoneMode) return Promise.resolve(none);
    this.realisticInfo ??= fetch(`${this.opts.proxyBase}/mockups?productId=${encodeURIComponent(this.opts.productId)}&info=1`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ available: boolean; images: number }>) : none))
      .then((v) => (v && v.available && v.images > 0 ? { available: true, images: Math.min(v.images, 4) } : none))
      .catch(() => none);
    return this.realisticInfo;
  }

  private realisticUrl(index: number) {
    const q = new URLSearchParams({ productId: this.opts.productId, variantId: this.variantId, i: String(index) });
    for (const [k, v] of Object.entries(this.doc.fields ?? {})) if (v) q.set(`f.${k}`, v);
    return `${this.opts.proxyBase}/mockups?${q.toString()}`;
  }

  private designPreviewGrid() {
    const grid = el("div", { class: "tt-dialog__grid" });
    for (const area of this.config.areas) {
      const layers = this.layers(area.id);
      if (!layers.length && !area.artworkUrl && this.config.areas.length > 1) continue;
      const fig = el("figure", { class: "tt-dialog__item" });
      const photo = this.mockupUrl(area);
      const ratio = this.mockup.naturalWidth && area.id === this.areaId ? this.mockup.naturalHeight / this.mockup.naturalWidth : 1.2;
      fig.innerHTML = renderMockupSvg(area, layers, photo ? { href: shopifyImage(photo, 1200), width: 1000, height: 1000 * ratio } : null, {
        width: 1000,
        resolveImage: this.resolveImage,
        idPrefix: `ttp${area.id}`,
        artwork: this.artworkFor(area),
      });
      fig.appendChild(el("figcaption", {}, area.label));
      grid.appendChild(fig);
    }
    if (!grid.childElementCount) grid.appendChild(el("p", {}, this.emptyHint()));
    return grid;
  }

  private realisticGrid(images: number) {
    const grid = el("div", { class: "tt-dialog__grid tt-dialog__grid--photos" });
    const captions = [this.t("mockup_personalized", "Your personalization"), this.t("mockup_other_side", "Other side")];
    const kit = this.kit;
    if (kit) {
      // Drawn in the browser from the kit: instant, and exactly what the stage shows.
      for (let i = 0; i < Math.min(images, kit.sideCount); i++) {
        const fig = el("figure", { class: "tt-dialog__item tt-photo" });
        const c = el("canvas", { class: "tt-photo__img", role: "img", "aria-label": `${captions[i] ?? ""}: ${this.t("mockup_alt", "product photo preview")}` });
        kit.render(i, this.layers(kit.manifest.area.id), this.canvasImage, c);
        fig.appendChild(c);
        if (captions[i]) fig.appendChild(el("figcaption", {}, captions[i]));
        grid.appendChild(fig);
      }
      return grid;
    }
    for (let i = 0; i < images; i++) {
      const fig = el("figure", { class: "tt-dialog__item tt-photo is-loading" });
      const status = el("p", { class: "tt-photo__status", role: "status" }, this.t("mockup_loading", "Creating your preview…"));
      const img = el("img", { class: "tt-photo__img", alt: `${captions[i] ?? ""}: ${this.t("mockup_alt", "product photo preview")}`, decoding: "async" });
      img.addEventListener("load", () => {
        fig.classList.remove("is-loading");
        status.textContent = "";
      });
      img.addEventListener("error", async () => {
        fig.classList.remove("is-loading");
        fig.classList.add("is-error");
        let message = this.t("mockup_error", "The photo preview isn't available right now. The design preview shows exactly what will print.");
        try {
          const res = await fetch(img.src, { credentials: "same-origin", headers: { Accept: "application/json" } });
          const body = (await res.json()) as { error?: string; errors?: Record<string, string> };
          if (res.status === 422) message = Object.values(body.errors ?? {})[0] ?? this.t("mockup_fill", "Fill in your personalization to see it on the product.");
          else if (res.status === 429 || res.status === 503) message = this.t("mockup_busy", "Lots of previews right now. Try again in a moment.");
        } catch {
          // keep the generic message
        }
        status.textContent = message;
      });
      img.src = this.realisticUrl(i);
      fig.append(img, status);
      if (captions[i]) fig.appendChild(el("figcaption", {}, captions[i]));
      grid.appendChild(fig);
    }
    return grid;
  }

  private openPreview() {
    const d = this.dialog;
    d.innerHTML = "";
    const close = el("button", { type: "button", class: "tt-dialog__close tt-icon-btn", "aria-label": this.t("close", "Close") });
    close.appendChild(icon("close"));
    close.addEventListener("click", () => d.close());
    d.appendChild(close);
    d.appendChild(el("h2", { class: "tt-dialog__title" }, this.t("preview_title", "Preview your personalization")));
    const body = el("div", { class: "tt-dialog__body" });
    d.appendChild(body);
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    }, { once: true });

    // Products with a product photo template show the personalization on the
    // real product only; others keep the design preview.
    void this.realistic().then(({ available, images }) => {
      if (!d.open || !d.contains(body)) return;
      body.appendChild(available ? this.realisticGrid(images) : this.designPreviewGrid());
    });
  }


  // -------------------------------------------------------------------------
  // Saved designs
  // -------------------------------------------------------------------------

  private storageKey() {
    return `${STORAGE_PREFIX}${this.opts.productId}`;
  }

  private remember() {
    try {
      if (this.designId && this.token)
        localStorage.setItem(this.storageKey(), JSON.stringify({ id: this.designId, token: this.token, carted: this.carted }));
    } catch {
      // storage may be unavailable (private mode)
    }
  }

  private async resume() {
    let saved: { id: string; token: string; carted?: boolean } | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(this.storageKey()) ?? "null");
    } catch {
      saved = null;
    }
    if (!saved?.id) return;
    try {
      const design = await this.api.load(saved.id, saved.token);
      if (!design.editable) {
        // Already ordered: start fresh rather than reopening a locked design.
        localStorage.removeItem(this.storageKey());
        return;
      }
      this.applyDesign(design);
      this.carted = saved.carted !== false;
      this.remember();
      this.setStatus(this.t("restored", "We restored your last design."));
    } catch {
      try {
        localStorage.removeItem(this.storageKey());
      } catch {
        // ignore
      }
    }
  }

  private applyDesign(design: LoadedDesign) {
    for (const [id, u] of Object.entries(design.uploads)) this.uploads.set(id, u);
    // Keep only areas this template still has.
    if (this.zoneMode) {
      const fields: Record<string, string> = {};
      for (const z of this.config.zones) {
        const v = design.document.fields?.[z.id];
        if (typeof v === "string" && v) fields[z.id] = v;
      }
      this.doc = { version: 1, areas: this.zoneLayers(fields), fields };
      this.fillZoneInputs();
    } else {
      const areas: DesignDocument["areas"] = {};
      for (const a of this.config.areas) if (design.document.areas[a.id]) areas[a.id] = design.document.areas[a.id];
      this.doc = { version: 1, areas };
    }
    this.designId = design.id;
    this.token = design.token;
    this.carted = true; // a design opened from the server may already be in a cart
    this.selectedId = null;
    this.savedSnapshot = JSON.stringify(this.doc);
    this.setCartProperties(design.summary, design.id);
    this.remember();
    this.renderAll();
  }

  private async openMyDesigns() {
    const d = this.dialog;
    d.innerHTML = "";
    const close = el("button", { type: "button", class: "tt-dialog__close tt-icon-btn", "aria-label": this.t("close", "Close") });
    close.appendChild(icon("close"));
    close.addEventListener("click", () => d.close());
    d.append(close, el("h2", { class: "tt-dialog__title" }, this.t("my_designs", "My designs")));
    const list = el("ul", { class: "tt-saved" });
    list.appendChild(el("li", {}, this.t("loading", "Loading…")));
    d.appendChild(list);
    if (typeof d.showModal === "function") d.showModal();
    try {
      const res = await this.api.list(this.opts.productId);
      list.innerHTML = "";
      if (!res.designs.length) list.appendChild(el("li", {}, this.t("no_designs", "You haven't saved a design for this product yet.")));
      for (const s of res.designs) {
        const li = el("li");
        const b = el("button", { type: "button", class: "tt-btn tt-btn--secondary tt-btn--small" }, s.summary || this.t("untitled", "Untitled design"));
        const meta = el("small", {}, `${new Date(s.updatedAt).toLocaleDateString()}${s.status !== "draft" ? ` · ${this.t("ordered", "ordered")}` : ""}`);
        b.addEventListener("click", async () => {
          try {
            const design = s.status === "draft" ? await this.api.load(s.id, null) : await this.api.duplicate(s.id, null);
            this.applyDesign(design);
            d.close();
            this.setStatus(this.t("opened", "Design opened."));
          } catch (err) {
            this.showError((err as Error).message);
            d.close();
          }
        });
        li.append(b, meta);
        list.appendChild(li);
      }
    } catch (err) {
      list.innerHTML = "";
      list.appendChild(el("li", {}, (err as Error).message));
    }
  }

  // -------------------------------------------------------------------------
  // Save and add to cart
  // -------------------------------------------------------------------------

  private validate(): string[] {
    const uploads = new Map<string, UploadInfo>([...this.uploads].map(([id, u]) => [id, { id, width: u.width, height: u.height }]));
    const doc = { version: 1, areas: Object.fromEntries(Object.entries(this.doc.areas).filter(([, ls]) => ls.length)), fields: this.doc.fields ?? {} };
    const result = parseDesign(this.config, doc, { uploads });
    if (result.ok) return [];
    return Object.entries(result.errors).map(([key, msg]) => {
      if (key.startsWith("fields.")) {
        const zone = this.config.zones.find((z) => z.id === key.slice(7));
        return zone ? `${zone.label}: ${msg}` : msg;
      }
      const areaId = key.split(".")[1];
      const area = this.config.areas.find((a) => a.id === areaId);
      return area && this.config.areas.length > 1 ? `${area.label}: ${msg}` : msg;
    });
  }

  private async save(): Promise<boolean> {
    if (this.busy) return false;
    this.setBusy(true, "");
    const failed = await this.flushUploads();
    this.setBusy(false, "");
    if (failed.length) {
      this.showError(failed);
      return false;
    }
    const problems = this.validate();
    if (problems.length) {
      this.showError(problems);
      return false;
    }
    this.setBusy(true, this.t("saving", "Saving your design…"));
    const doc: DesignDocument = { version: 1, areas: Object.fromEntries(Object.entries(this.doc.areas).filter(([, ls]) => ls.length)) };
    if (this.zoneMode) doc.fields = this.doc.fields ?? {};
    try {
      let res;
      try {
        res = this.carted
          ? await this.api.save({ productId: this.opts.productId, variantId: this.variantId, design: doc })
          : await this.api.save({ productId: this.opts.productId, variantId: this.variantId, design: doc, designId: this.designId, token: this.token });
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          // The previous design was ordered; save this as a new one.
          res = await this.api.save({ productId: this.opts.productId, variantId: this.variantId, design: doc });
        } else throw err;
      }
      this.designId = res.designId;
      this.token = res.token;
      this.carted = false;
      this.savedSnapshot = JSON.stringify(this.doc);
      this.setCartProperties(res.summary, res.designId);
      this.remember();
      this.setBusy(false, "");
      return true;
    } catch (err) {
      this.setBusy(false, "");
      const e = err as ApiError;
      this.showError(Object.keys(e.errors ?? {}).length ? Object.values(e.errors) : e.message);
      return false;
    }
  }

  private markCarted() {
    this.carted = true;
    this.remember();
  }

  private setCartProperties(summary: string, id: string) {
    this.hiddenSummary.value = summary;
    this.hiddenId.value = id;
    this.hiddenSummary.disabled = false;
    this.hiddenId.disabled = false;
  }

  private markUnsaved() {
    if (this.dirty) {
      this.hiddenSummary.disabled = true;
      this.hiddenId.disabled = true;
    } else if (this.designId) {
      this.hiddenSummary.disabled = false;
      this.hiddenId.disabled = false;
    }
  }

  private bindForm() {
    const form = this.form;
    if (!form) {
      this.showError(this.t("no_form", "This product page has no add to cart form, so designs can't be added to the cart."));
      return;
    }
    form.addEventListener(
      "submit",
      (e) => {
        if (this.resubmitting) {
          this.resubmitting = false;
          return;
        }
        const empty = this.layerCount === 0;
        if (empty && !this.config.requireDesign) {
          this.hiddenSummary.disabled = true;
          this.hiddenId.disabled = true;
          return;
        }
        if (!this.dirty && this.designId && !empty) {
          this.markCarted(); // saved design, properties set
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        if (this.busy) return;
        const submitter = (e as SubmitEvent).submitter as HTMLElement | null;
        void this.save().then((ok) => {
          if (!ok) {
            this.root.scrollIntoView?.({ behavior: "smooth", block: "center" });
            return;
          }
          this.resubmitting = true;
          this.markCarted();
          if (typeof form.requestSubmit === "function") form.requestSubmit(submitter && (submitter as HTMLButtonElement).form === form ? (submitter as HTMLButtonElement) : undefined);
          else form.submit();
        });
      },
      true,
    );
  }

  private bindVariantChanges() {
    const update = (id: string | null | undefined) => {
      if (!id || id === this.variantId) return;
      this.variantId = id;
      this.renderStage();
      const poster = this.poster?.querySelector("img");
      const photo = this.opts.variantImages[id];
      if (poster && photo) poster.src = photo;
      // Browser preview: fetch this variant's photo colours once, then redraw.
      void this.kit?.setVariant(id).then(() => this.drawKit(), () => undefined);
    };
    this.form?.addEventListener("change", (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (t.name === "id") update(t.value);
    });
    // Themes often update the hidden variant input without a change event.
    const idInput = this.form?.querySelector<HTMLInputElement>('[name="id"]');
    if (idInput) new MutationObserver(() => update(idInput.value)).observe(idInput, { attributes: true, attributeFilter: ["value"] });
    document.addEventListener("variant:change", (e) => update(String((e as CustomEvent).detail?.variant?.id ?? "")));
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  private setBusy(busy: boolean, message: string) {
    this.busy = busy;
    this.updateToolbar();
    this.setStatus(message);
  }

  private setStatus(message: string) {
    this.status.textContent = message;
  }

  private showError(message: string | string[]) {
    const list = Array.isArray(message) ? message : [message];
    this.errorBox.innerHTML = list.length > 1 ? `<ul>${list.map((m) => `<li>${escapeXml(m)}</li>`).join("")}</ul>` : escapeXml(list[0] ?? "");
    this.errorBox.hidden = list.length === 0;
  }

  private clearError() {
    if (!this.errorBox.hidden) {
      this.errorBox.hidden = true;
      this.errorBox.textContent = "";
    }
  }
}

function readJson<T>(root: HTMLElement, selector: string, fallback: T): T {
  const node = root.querySelector(selector);
  try {
    return node?.textContent ? (JSON.parse(node.textContent) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function initCustomizers(scope: ParentNode = document) {
  scope.querySelectorAll<HTMLElement>("[data-typetees-customizer]").forEach((host) => {
    if (host.dataset.ttReady) return;
    const config = readJson<StorefrontConfig | null>(host, "script[data-config]", null);
    if (!config?.enabled || !config.areas?.length) return;
    // Fill fields older metafield versions may lack.
    config.text.fonts = config.text.fonts.filter((f) => FONT_CATALOG.some((c) => c.family === f));
    config.zones = Array.isArray(config.zones) ? config.zones.filter((z) => FONT_CATALOG.some((c) => c.family === z.font)) : [];
    host.dataset.ttReady = "true";
    const mountPoint = host.querySelector<HTMLElement>("[data-mount]") ?? host;
    new Customizer({
      root: mountPoint,
      config,
      productId: host.dataset.productId ?? "",
      variantId: host.dataset.variantId ?? "",
      variantImages: readJson(host, "script[data-variant-images]", {}),
      productImage: host.dataset.productImage ?? "",
      proxyBase: host.dataset.proxyBase ?? "/apps/typetees",
      loggedIn: host.dataset.loggedIn === "true",
      strings: readJson(host, "script[data-strings]", {}),
    }).mount();
  });
}

if (typeof window !== "undefined") {
  const run = () => initCustomizers();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
  document.addEventListener("shopify:section:load", (e) => initCustomizers(e.target as ParentNode));
}

/** Identifies a picked file by its content, so picking it twice reuses one upload. */
async function fileKey(file: File) {
  try {
    if (crypto?.subtle) {
      const bytes =
        typeof file.arrayBuffer === "function"
          ? await file.arrayBuffer()
          : await new Promise<ArrayBuffer>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(r.result as ArrayBuffer);
              r.onerror = () => reject(r.error);
              r.readAsArrayBuffer(file);
            });
      const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
      return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    // fall through
  }
  return `${file.name}|${file.size}|${file.lastModified}`;
}
