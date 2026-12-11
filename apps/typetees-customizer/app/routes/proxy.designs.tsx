import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { listCustomerDesigns } from "../models/designs.server";
import { handleErrors, json } from "../services/http.server";
import { readJsonBody, requireProxy, toProductGid } from "../services/proxy.server";
import { saveDesignFromStorefront } from "../services/designs-api.server";

// Storefront: /apps/typetees/designs
// GET  -> the logged-in customer's saved designs (optionally ?productId=)
// POST -> create or update a design: { productId, variantId, design, designId?, token? }

export const loader = ({ request }: LoaderFunctionArgs) =>
  handleErrors(async () => {
    const ctx = await requireProxy(request);
    if (!ctx.customerId) return json({ designs: [], loggedIn: false });
    const productId = toProductGid(new URL(request.url).searchParams.get("productId"));
    const designs = await listCustomerDesigns(ctx.shop, ctx.customerId, productId ?? undefined);
    return json({
      loggedIn: true,
      designs: designs.map((d) => ({
        id: d.id,
        productId: d.productId,
        summary: d.summary,
        status: d.status,
        updatedAt: d.updatedAt.toISOString(),
      })),
    });
  });

export const action = ({ request }: ActionFunctionArgs) =>
  handleErrors(async () => {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const ctx = await requireProxy(request, { name: "design", max: 60, windowMs: 60_000 });
    const body = await readJsonBody(request, 64 * 1024);
    return json(await saveDesignFromStorefront(ctx, body), body.designId ? 200 : 201);
  });
