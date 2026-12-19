// The staff member behind an embedded admin request: Shopify's session token names the user
// (`sub`). Used for "record Admin identity" (spec 4.4). Never a customer-visible value.
export function actorFrom(ctx: { sessionToken?: { sub?: string } | null }): string | null {
  const sub = ctx.sessionToken?.sub;
  return typeof sub === "string" && /^\d{1,20}$/.test(sub) ? `shopify-user:${sub}` : null;
}

export async function shopTimeZone(graphql: (q: string) => Promise<Response>): Promise<string> {
  try {
    const res = await graphql(`#graphql
      query ReviewShopTimeZone { shop { ianaTimezone } }`);
    const body = (await res.json()) as { data?: { shop?: { ianaTimezone?: string } } };
    return body.data?.shop?.ianaTimezone ?? "UTC";
  } catch {
    return "UTC";
  }
}
