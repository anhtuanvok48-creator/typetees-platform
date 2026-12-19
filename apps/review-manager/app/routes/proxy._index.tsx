import type { LoaderFunctionArgs } from "react-router";
import { authenticateProxy } from "../lib/proxy.server";
import { reviewPageLiquid } from "../storefront/review-page";

// GET https://{shop}/apps/reviews — the customer "Write a review" page (spec 3.1–3.8).
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop, liquid } = await authenticateProxy(request);
  if (!shop) return new Response("Reviews are not available right now.", { status: 503 });
  return liquid(reviewPageLiquid(), { headers: { "Cache-Control": "no-store" } });
};
