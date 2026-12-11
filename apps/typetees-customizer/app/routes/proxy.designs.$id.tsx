import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { canAccessDesign, duplicateDesign, getDesign } from "../models/designs.server";
import { handleErrors, HttpError, json } from "../services/http.server";
import { readJsonBody, requireProxy } from "../services/proxy.server";
import { loadDesignForStorefront } from "../services/designs-api.server";

// Storefront: /apps/typetees/designs/:id
// GET  ?token=...                -> design document and signed upload URLs
// POST { intent: "duplicate", token } -> editable copy of an ordered design

export const loader = ({ request, params }: LoaderFunctionArgs) =>
  handleErrors(async () => {
    const ctx = await requireProxy(request, { name: "design-read", max: 120, windowMs: 60_000 });
    const token = new URL(request.url).searchParams.get("token");
    return json(await loadDesignForStorefront(ctx, params.id ?? "", token));
  });

export const action = ({ request, params }: ActionFunctionArgs) =>
  handleErrors(async () => {
    const ctx = await requireProxy(request, { name: "design", max: 60, windowMs: 60_000 });
    const body = await readJsonBody(request, 4096);
    if (body.intent !== "duplicate") throw new HttpError(400, "Unknown action.");
    const source = await getDesign(ctx.shop, params.id ?? "");
    const token = typeof body.token === "string" ? body.token : null;
    if (!source || !canAccessDesign(source, { token, customerId: ctx.customerId })) {
      throw new HttpError(404, "Design not found.");
    }
    const copy = await duplicateDesign(ctx.shop, source.id, ctx.customerId);
    return json(await loadDesignForStorefront(ctx, copy!.id, copy!.accessToken), 201);
  });
