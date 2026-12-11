import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { toLineItemProperties, validateDesign } from "../customizer/config";
import { createDesign, getTemplateByProduct } from "../models/customizer.server";

// Storefront requests arrive through the app proxy:
//   https://{shop}/apps/typetees/designs  ->  {app}/proxy/designs
// Shopify signs every proxied request; authenticate.public.appProxy verifies it.

const MAX_BODY_BYTES = 4_096;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Liquid's product.id is numeric; the database stores Admin GraphQL GIDs. */
export function toProductGid(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (/^\d+$/.test(value)) return `gid://shopify/Product/${value}`;
  if (/^gid:\/\/shopify\/Product\/\d+$/.test(value)) return value;
  return null;
}

function toVariantGid(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  return /^\d+$/.test(value) ? `gid://shopify/ProductVariant/${value}` : null;
}

export const loader = () => json({ error: "Method not allowed" }, 405);

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.public.appProxy(request);
  const shop = session?.shop;
  if (!shop) return json({ error: "App is not installed on this shop" }, 401);

  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "Request too large" }, 413);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const productId = toProductGid(body.productId);
  if (!productId) return json({ errors: { productId: "Unknown product." } }, 422);

  const template = await getTemplateByProduct(shop, productId);
  if (!template) return json({ error: "This product isn't customizable" }, 404);

  const result = validateDesign(template, body);
  if (!result.ok) return json({ errors: result.errors }, 422);

  const design = await createDesign(shop, template.id, result.value, toVariantGid(body.variantId));
  return json({ designId: design.id, properties: toLineItemProperties(result.value, design.id) }, 201);
};
