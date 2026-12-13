import type { Config } from "@react-router/dev/config";

// React Router 7.18 rejects a form action (400 "Bad Request") when the
// browser's Origin doesn't match request.url. Under `shopify app dev` the
// tunnel terminates TLS, so the dev server sees http://<tunnel host> while the
// embedded admin page sends Origin https://<tunnel host>: every admin form
// post failed in dev. Allowing the app's own host (from SHOPIFY_APP_URL) fixes
// that without letting any other site post actions. Production already
// matches (server/app.mjs trusts the forwarded protocol), and allowing its own
// host there changes nothing.
const appHost = (() => {
  try {
    return process.env.SHOPIFY_APP_URL ? new URL(process.env.SHOPIFY_APP_URL).host : null;
  } catch {
    return null;
  }
})();

export default {
  ...(appHost ? { allowedActionOrigins: [appHost] } : {}),
} satisfies Config;
