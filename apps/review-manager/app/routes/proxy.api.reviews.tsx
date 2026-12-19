import type { ActionFunctionArgs } from "react-router";
import { authenticateProxy, json, readJson, STATUS_FOR_ERROR } from "../lib/proxy.server";
import { submitReview } from "../services/review-submit.server";

// POST /apps/reviews/api/reviews  { sessionToken, productId, rating, content }
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, graphql } = await authenticateProxy(request);
  if (!shop) return json({ ok: false, error: "unavailable", message: "Reviews are not available right now." }, 503);
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: "invalid_content", message: "Bad request." }, 400);
  const r = await submitReview({ shop, sessionToken: body.sessionToken, productId: body.productId, rating: body.rating, content: body.content }, graphql);
  return json(r, r.ok ? 200 : STATUS_FOR_ERROR[r.error]);
};

export const loader = () => json({ ok: false, error: "method_not_allowed" }, 405);
