import type { LoaderFunctionArgs } from "react-router";
import { LiveMockupError, LIVE_MOCKUP_MAX_IMAGES, liveMockupInfo, liveMockupKit, liveMockupKitPart, renderLiveMockup, type KitPart } from "../models/studio-live-mockups.server";
import { handleErrors, HttpError, json } from "../services/http.server";
import { requireProxy, toProductGid, toVariantGid } from "../services/proxy.server";
import { log } from "../services/logger.server";

// Storefront: GET /apps/typetees/mockups — Realistic Mockup Preview.
//   ?productId=…&info=1                     -> { available, images }
//   ?productId=…&variantId=…&i=0&f.<zone>=… -> JPEG of the product photo with
//                                              the personalization (presentation
//                                              only, nothing is stored)
//   &draft=1                                -> live stage: blank/invalid values
//                                              are left out instead of failing
//   ?productId=…&kit=1                      -> browser preview kit manifest (JSON)
//   ?productId=…&kit=1&part=map|hl|art&i=…  -> kit parts (immutable per kit key)
//   ?productId=…&kit=1&part=base&i=…&variantId=… -> photo with the variant's colours
// The kit lets the storefront draw the realistic preview itself on every
// keystroke; the per-request render above is kept as its fallback.

const MAX_FIELDS = 4;
const KIT_PARTS: KitPart[] = ["map", "hl", "base", "art"];
const MAX_FIELD_LENGTH = 64;

export const loader = ({ request }: LoaderFunctionArgs) =>
  handleErrors(async () => {
    const url = new URL(request.url);
    const info = url.searchParams.get("info") === "1";
    const draft = url.searchParams.get("draft") === "1";
    const kit = url.searchParams.get("kit") === "1";
    const limit = info
      ? { name: "mockup-info", max: 60, windowMs: 60_000 }
      : kit
        ? { name: "mockup-kit", max: 60, windowMs: 60_000 } // a handful per page view
      : draft
        ? { name: "mockup-live", max: 90, windowMs: 60_000 } // live stage, debounced while typing
        : { name: "mockup", max: 40, windowMs: 60_000 };
    const ctx = await requireProxy(request, limit);
    const productId = toProductGid(url.searchParams.get("productId"));
    if (!productId) throw new HttpError(400, "Missing product.");
    if (info) return json(await liveMockupInfo(ctx.shop, productId), 200, { "Cache-Control": "public, max-age=60" });

    if (kit) {
      try {
        const part = url.searchParams.get("part");
        if (!part) return json(await liveMockupKit(ctx.shop, productId), 200, { "Cache-Control": "public, max-age=60" });
        if (!KIT_PARTS.includes(part as KitPart)) throw new HttpError(400, "Invalid part.");
        const side = Number(url.searchParams.get("i") ?? "0");
        if (!Number.isInteger(side) || side < 0 || side >= LIVE_MOCKUP_MAX_IMAGES) throw new HttpError(400, "Invalid image.");
        const started = performance.now();
        const out = await liveMockupKitPart({ shop: ctx.shop, productId, part: part as KitPart, side, variantId: toVariantGid(url.searchParams.get("variantId")) });
        log.info("studio.live_kit", { shop: ctx.shop, part, ms: Math.round(performance.now() - started), bytes: out.bytes.length });
        const etag = `"${out.key}-${part}-${side}"`;
        if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
        // The client puts the manifest key in every part URL, so parts can be cached for long.
        return new Response(new Uint8Array(out.bytes), { headers: { "Content-Type": out.mimeType, "Cache-Control": "public, max-age=86400", ETag: etag } });
      } catch (err) {
        if (err instanceof LiveMockupError) return json(err.body, err.status);
        throw err;
      }
    }

    const index = Number(url.searchParams.get("i") ?? "0");
    if (!Number.isInteger(index) || index < 0 || index >= LIVE_MOCKUP_MAX_IMAGES) throw new HttpError(400, "Invalid image.");
    const fields: Record<string, string> = {};
    for (const [k, v] of url.searchParams) {
      if (!k.startsWith("f.")) continue;
      const id = k.slice(2);
      if (!/^[a-z0-9_-]{1,40}$/i.test(id) || v.length > MAX_FIELD_LENGTH) throw new HttpError(400, "Invalid personalization.");
      fields[id] = v;
      if (Object.keys(fields).length > MAX_FIELDS) throw new HttpError(400, "Invalid personalization.");
    }

    try {
      const started = performance.now();
      const out = await renderLiveMockup({ shop: ctx.shop, productId, variantId: toVariantGid(url.searchParams.get("variantId")), index, fields, draft });
      log.info("studio.live_mockup", { shop: ctx.shop, ms: Math.round(performance.now() - started) });
      if (request.headers.get("if-none-match") === out.etag) return new Response(null, { status: 304, headers: { ETag: out.etag } });
      return new Response(new Uint8Array(out.image), {
        headers: { "Content-Type": out.mimeType, "Cache-Control": "public, max-age=600", ETag: out.etag },
      });
    } catch (err) {
      if (err instanceof LiveMockupError) return json(err.body, err.status);
      throw err;
    }
  });
