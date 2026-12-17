/**
 * Dev only: a local storefront harness for the Customer Customizer, to check
 * and measure the browser preview in a real browser without Shopify.
 *
 *   npm run studio:preview-harness -- --templates <template-package dir> [--port 4789] [--latency 250] [--bundle <customizer.js>]
 *
 * --latency delays every proxy response (Shopify app proxy + Railway round trip);
 * --bundle serves another customizer.js build, e.g. an older one for comparison.
 *
 * Pages:
 *   /        mug (locked artwork + zones) with the browser-rendered kit preview
 *   /legacy  the same page with the kit disabled: server render per change (old path)
 *   /free    free layout (text + image upload) on the default template
 *
 * It emulates the app proxy endpoints the bundle calls (fonts, mockups incl.
 * kit parts, uploads, designs) with the real renderer code and the local mug
 * template package. Nothing is stored and nothing leaves the machine. It is
 * not the app: auth, signatures, R2 and Shopify are out of scope.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { fontById } from "../../app/customizer/fonts";
import { renderPrintSvg } from "../../app/customizer/render";
import { defaultTemplateConfig, toStorefrontConfig, type TemplateConfig } from "../../app/customizer/schema";
import { buildZoneDesign } from "../../app/customizer/zones";
import { allFontFiles, fontFilePath } from "../../app/services/fonts.server";
import { encodeKitMap, KIT_VERSION, type KitManifest } from "../../app/studio/mockup/kit";
import { buildKitBase, buildKitHighlights, buildKitMap, kitArtWidth, kitSize } from "../../app/studio/mockup/kit.server";
import { loadView, renderMockup, type PrintAreaGeometry } from "../../app/studio/mockup/render.server";
import { parseMockupView } from "../../app/studio/mockup/view";
import { orderSides } from "../../app/models/studio-live-mockups.server";
import { PRODUCTS, templateFor } from "../product-launch/catalog";

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const ROOT = path.resolve(APP, "../..");

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing --${name}`);
}

const VARIANTS: Record<string, Record<string, string>> = { "101": {}, "102": { handle: "#1b1c1f", inside: "#1b1c1f" }, "103": { handle: "#1f2b4a", inside: "#1f2b4a" } };

async function main() {
  const port = Number(arg("port", "4789"));
  const latency = Number(arg("latency", "0"));
  const noCache = process.argv.includes("--no-cache"); // every visit downloads everything (first visit)
  const preload = !process.argv.includes("--bundle"); // the older bundles' Liquid had no preload hints
  const bundle = path.resolve(arg("bundle", path.join(APP, "extensions/customizer-block/assets/customizer.js")));
  const templatesDir = path.resolve(arg("templates"));
  const viewDir = readdirSync(templatesDir).filter((d) => existsSync(path.join(templatesDir, d, "view.json"))).sort()[0];
  const view = parseMockupView(JSON.parse(readFileSync(path.join(templatesDir, viewDir, "view.json"), "utf8")));
  const loaded = await loadView(view, async (k) => readFileSync(path.join(templatesDir, viewDir, k)));

  const product = PRODUCTS.find((p) => p.key === "mug")!;
  const mugTemplate = templateFor(product, { artwork: {}, mockup: {}, box: {} });
  const area = mugTemplate.areas[0];
  area.artworkUrl = "/art-preview.png"; // local stand-in for the Shopify CDN artwork
  const master = readFileSync(path.join(ROOT, "docs/product-launch/design/3-mug/production/wrap.png"));
  const mmeta = await sharp(master).metadata();
  const printAreas: Record<string, PrintAreaGeometry> = { wrap: { widthMm: product.areas[0].mm.w, heightMm: product.areas[0].mm.h, wraps: true } };
  const masterSizes = { wrap: { width: mmeta.width!, height: mmeta.height! } };
  const artPreview = await sharp(master).resize(1600).png().toBuffer();

  // Build the kit once (as the app does on first request, then caches).
  const t0 = performance.now();
  // Sides in the app's display order (personalized side first).
  const ordered = orderSides(view, mugTemplate.areas, mugTemplate.zones).slice(0, 2);
  const sideKeys = ordered.map((s) => s.sideKey);
  const sides: { key: string; map: Buffer; hl: Buffer | null }[] = [];
  let artWidth = 0, size = 1000;
  for (const key of sideKeys) {
    const side = view.sides.find((s) => s.key === key)!;
    size = kitSize(loaded, side, 1000);
    const { map } = buildKitMap(loaded, side, printAreas, masterSizes, size);
    artWidth = Math.max(artWidth, kitArtWidth(map));
    const hl = await buildKitHighlights(loaded, side, size);
    sides.push({
      key,
      map: gzipSync(encodeKitMap(map), { level: 9 }),
      hl: hl ? await sharp(Buffer.from(hl.data), { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer() : null,
    });
  }
  artWidth = Math.min(artWidth, mmeta.width!);
  const art = await sharp(master).resize(artWidth, Math.round((artWidth * area.heightIn) / area.widthIn), { fit: "fill" }).webp({ quality: 92, alphaQuality: 100 }).toBuffer();
  const bases = new Map<string, Buffer>();
  const manifest: KitManifest = {
    version: KIT_VERSION,
    key: "harness",
    size,
    area: { id: area.id, widthIn: area.widthIn, heightIn: area.heightIn, wraps: true },
    artWidth,
    sides: ordered.map((s, i) => ({ key: s.sideKey, personalized: s.personalized, highlights: sides[i].hl !== null })),
    lut: view.curvesLut ?? null,
  };
  console.log(`kit built in ${Math.round(performance.now() - t0)} ms (size ${size}, art width ${artWidth}, sides ${sideKeys.join(", ")})`);

  async function legacyRender(fields: Record<string, string>, variant: string, sideIndex: number) {
    const relaxed = mugTemplate.zones.map((z) => ({ ...z, required: false }));
    const built = buildZoneDesign(relaxed, mugTemplate.areas, fields);
    const layers = built.ok ? built.value.areas[area.id] ?? [] : [];
    let m = master;
    if (layers.length) {
      const svg = renderPrintSvg(area, layers, { width: mmeta.width!, resolveImage: () => null, artwork: { href: `data:image/png;base64,${master.toString("base64")}`, width: mmeta.width!, height: mmeta.height! } });
      m = Buffer.from(new Resvg(svg, { font: { fontFiles: allFontFiles(), loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng());
    }
    const r = await renderMockup({ loaded, printAreas, masters: { wrap: m }, sideKey: sideKeys[sideIndex], colours: VARIANTS[variant] ?? {} });
    return sharp(r.image).resize(1000, 1000, { fit: "inside" }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
  }

  const freeTemplate: TemplateConfig = defaultTemplateConfig();
  const page = (config: unknown, proxyBase: string, title: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<script>(()=>{window.__states=[];let last="";const tick=()=>{const st=document.querySelector(".tt-stage");let s="none";if(st){const c=st.classList,poster=st.querySelector(".tt-stage__poster-img"),photo=st.querySelector(".tt-stage__photo");if(c.contains("is-live"))s="live";else if(c.contains("is-pending"))s=poster&&poster.complete&&poster.naturalWidth?"poster":"poster-loading";else s=photo&&photo.complete&&photo.naturalWidth?"flat":"flat-loading"}if(s!==last){window.__states.push([Math.round(performance.now()),s]);last=s}};new MutationObserver(tick).observe(document,{subtree:true,childList:true,attributes:true});addEventListener("load",tick,true)})()</script><link rel="stylesheet" href="/assets/customizer.css">
${preload && proxyBase === "/apps/typetees" && (config as { zones: unknown[] }).zones.length ? `<link rel="preload" as="fetch" crossorigin="anonymous" href="${proxyBase}/mockups?productId=42&kit=1"><link rel="preload" as="image" fetchpriority="high" href="/poster.jpg?v=102">` : ""}<style>body{font-family:system-ui;margin:24px;max-width:1100px}</style></head><body>
<h1 style="font-size:18px">${title}</h1>
<form id="pf" action="/cart/add" method="post">
<select name="id"><option value="101">White</option><option value="102" selected>Black</option><option value="103">Navy</option></select>
<div class="tt-host" data-typetees-customizer data-product-id="42" data-variant-id="102" data-proxy-base="${proxyBase}" data-logged-in="false" data-product-image="">
<script type="application/json" data-config>${JSON.stringify(config)}</script>
<script type="application/json" data-variant-images>{"101":"/poster.jpg?v=101","102":"/poster.jpg?v=102","103":"/poster.jpg?v=103"}</script><script type="application/json" data-strings>{}</script>
<div data-mount></div></div><button type="submit">Add to cart</button></form>
<script>document.getElementById("pf").addEventListener("submit",e=>{e.preventDefault();window.__submitted=(window.__submitted||0)+1;});</script>
<script src="/assets/customizer.js" defer></script></body></html>`;

  const send = (res: ServerResponse, status: number, body: Buffer | string, type: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { "Content-Type": type, ...extra, ...(noCache || !extra["Cache-Control"] ? { "Cache-Control": "no-store" } : {}) });
    res.end(body);
  };
  const json = (res: ServerResponse, status: number, body: unknown) => send(res, status, JSON.stringify(body), "application/json");

  const posters = new Map<string, Promise<Buffer>>();
  async function proxy(req: IncomingMessage, res: ServerResponse, url: URL, legacy: boolean) {
    if (latency) await new Promise((ok) => setTimeout(ok, latency));
    const p = url.pathname.replace(/^(\/legacy)?\/apps\/typetees/, "");
    if (p.startsWith("/fonts/")) {
      const font = fontById(p.slice(7).replace(/\.ttf$/, ""));
      if (!font) return send(res, 404, "", "text/plain");
      return send(res, 200, readFileSync(fontFilePath(font)), "font/ttf", { "Cache-Control": "public, max-age=86400" });
    }
    if (p === "/mockups") {
      const q = url.searchParams;
      if (q.get("info") === "1") return json(res, 200, { available: true, images: 2 });
      if (q.get("kit") === "1") {
        if (legacy) return json(res, 404, { error: "kit_unsupported" });
        const part = q.get("part");
        const i = Number(q.get("i") ?? 0);
        const cache = { "Cache-Control": "public, max-age=86400" };
        if (!part) return json(res, 200, manifest);
        if (part === "art") return send(res, 200, art, "image/webp", cache);
        if (part === "map") return send(res, 200, sides[i].map, "application/octet-stream", cache);
        if (part === "hl") return sides[i].hl ? send(res, 200, sides[i].hl!, "image/jpeg", cache) : json(res, 404, {});
        if (part === "base") {
          const v = (q.get("variantId") ?? "").replace(/\D/g, "");
          const key = `${v}|${i}`;
          if (!bases.has(key)) {
            const side = view.sides.find((s) => s.key === sideKeys[i])!;
            const b = await buildKitBase(loaded, side, VARIANTS[v] ?? {}, size);
            bases.set(key, await sharp(Buffer.from(b.data), { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer());
          }
          return send(res, 200, bases.get(key)!, "image/jpeg", cache);
        }
      }
      const fields: Record<string, string> = {};
      for (const [k, v] of q) if (k.startsWith("f.")) fields[k.slice(2)] = v;
      const started = performance.now();
      const img = await legacyRender(fields, (q.get("variantId") ?? "").replace(/\D/g, ""), Number(q.get("i") ?? 0));
      res.setHeader("Server-Timing", `render;dur=${Math.round(performance.now() - started)}`);
      return send(res, 200, img, "image/jpeg");
    }
    if (p === "/uploads" && req.method === "POST") {
      const r = new Request(`http://x${url.pathname}`, { method: "POST", headers: req.headers as Record<string, string>, body: req as unknown as BodyInit, duplex: "half" } as RequestInit);
      const form = await r.formData();
      const file = form.get("file") as File;
      const meta = await sharp(Buffer.from(await file.arrayBuffer())).rotate().metadata();
      await new Promise((ok) => setTimeout(ok, 600)); // a realistic upload + normalize time
      const id = `cupload${Math.random().toString(36).slice(2, 14).padEnd(12, "0")}`;
      return json(res, 201, { uploadId: id, width: meta.autoOrient?.width ?? meta.width, height: meta.autoOrient?.height ?? meta.height, url: "/missing.png" });
    }
    if (p === "/designs" && req.method === "POST") {
      let body = "";
      for await (const c of req) body += c;
      (globalThis as { lastDesign?: unknown }).lastDesign = JSON.parse(body);
      return json(res, 201, { designId: "cdesign00000000001", token: "tok", summary: "Harness design", properties: {} });
    }
    if (p.startsWith("/designs")) return json(res, 200, { loggedIn: false, designs: [] });
    return send(res, 404, "", "text/plain");
  }

  createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    const done = (e: unknown) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, String(e), "text/plain");
    };
    try {
      if (url.pathname === "/" || url.pathname === "/legacy") {
        const legacy = url.pathname === "/legacy";
        return send(res, 200, page(toStorefrontConfig(mugTemplate), legacy ? "/legacy/apps/typetees" : "/apps/typetees", legacy ? "Mug: server render per change (old)" : "Mug: browser preview (new)"), "text/html");
      }
      if (url.pathname === "/free") return send(res, 200, page(toStorefrontConfig(freeTemplate), "/apps/typetees", "Free layout: text + image"), "text/html");
      if (url.pathname === "/assets/customizer.js") return send(res, 200, readFileSync(bundle), "text/javascript");
      if (url.pathname === "/poster.jpg") {
        // Stand-in for the variant's Shopify product photo (the Studio mockup, no personalization).
        const v = url.searchParams.get("v") ?? "102";
        if (!posters.has(v)) posters.set(v, legacyRender({}, v, 0));
        return void posters.get(v)!.then((b) => send(res, 200, b, "image/jpeg", { "Cache-Control": "public, max-age=86400" }), done);
      }
      if (url.pathname === "/assets/customizer.css") return send(res, 200, readFileSync(path.join(APP, "extensions/customizer-block/assets/customizer.css")), "text/css");
      if (url.pathname === "/art-preview.png") return send(res, 200, artPreview, "image/png");
      if (url.pathname === "/lastDesign") return json(res, 200, (globalThis as { lastDesign?: unknown }).lastDesign ?? null);
      if (/^(\/legacy)?\/apps\/typetees\//.test(url.pathname)) return void proxy(req, res, url, url.pathname.startsWith("/legacy")).catch(done);
      send(res, 404, "", "text/plain");
    } catch (e) {
      done(e);
    }
  }).listen(port, "127.0.0.1", () => console.log(`harness on http://127.0.0.1:${port}`));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
