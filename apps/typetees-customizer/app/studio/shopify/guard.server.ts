// Milestone 6 write guard (design §5.3, decision I1). Every Shopify write that
// Studio makes (product, variants, media, metafields, tags, deletion) passes
// assertStudioWriteAllowed(shop) first. A shop is allowed only when ALL hold:
//   1. STUDIO_ENABLED === "true";
//   2. the shop is in the code allow-list STUDIO_DEV_WRITE_SHOPS (not an env
//      label: changing it needs a code change and review);
//   3. the shop is also in the env allow-list STUDIO_SHOPIFY_WRITE_SHOPS
//      (comma-separated; unset by default, set only in the dev .env);
//   4. the shop is not a known production shop (refused first, whatever the
//      lists say).

export const STUDIO_DEV_WRITE_SHOPS: readonly string[] = ["typetees-development.myshopify.com"];

/** Known production shops: refused before anything else. */
export const PRODUCTION_SHOPS: readonly string[] = ["5nam01-r0.myshopify.com"];

export class StudioWriteRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudioWriteRefused";
  }
}

const norm = (s: string) => s.trim().toLowerCase();

/** Why a Studio write to this shop is refused, or null when it is allowed. */
export function studioWriteRefusal(shop: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const s = norm(shop ?? "");
  if (!s) return "No shop given.";
  if (PRODUCTION_SHOPS.includes(s) || (env.SHOP_CUSTOM_DOMAIN && norm(env.SHOP_CUSTOM_DOMAIN) === s)) {
    return `${s} is a production store. Studio never writes to it.`;
  }
  if (env.STUDIO_ENABLED !== "true") return "Studio is disabled (STUDIO_ENABLED is not true).";
  if (!STUDIO_DEV_WRITE_SHOPS.includes(s)) return `${s} is not a Studio development store.`;
  const listed = (env.STUDIO_SHOPIFY_WRITE_SHOPS ?? "").split(",").map(norm).filter(Boolean);
  if (!listed.includes(s)) return `${s} is not in STUDIO_SHOPIFY_WRITE_SHOPS.`;
  return null;
}

export function assertStudioWriteAllowed(shop: string, env: NodeJS.ProcessEnv = process.env) {
  const reason = studioWriteRefusal(shop, env);
  if (reason) throw new StudioWriteRefused(`Shopify write refused: ${reason}`);
}
