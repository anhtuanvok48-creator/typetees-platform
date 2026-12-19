import type { ActionFunctionArgs } from "react-router";
import { authenticateProxy, json, readJson, STATUS_FOR_ERROR } from "../lib/proxy.server";
import { startVerification } from "../services/verification.server";

// POST /apps/reviews/api/verify/start  { orderNumber, email }
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, clientKey, graphql } = await authenticateProxy(request);
  if (!shop) return json({ ok: false, error: "unavailable", message: "Reviews are not available right now." }, 503);
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: "invalid_input", message: "Bad request." }, 400);
  const r = await startVerification({ shop, orderNumber: body.orderNumber, email: body.email, clientKey }, graphql);
  return json(r, r.ok ? 200 : STATUS_FOR_ERROR[r.error]);
};

export const loader = () => json({ ok: false, error: "method_not_allowed" }, 405);
