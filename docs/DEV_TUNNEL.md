# Dev tunnel recovery

`shopify app dev` needs a public HTTPS tunnel so Shopify can reach the local app for admin pages, the app proxy (`/apps/typetees/*`) and webhooks. The default is a free Cloudflare quick tunnel (`*.trycloudflare.com`).

## Symptoms of a dead tunnel

- Storefront calls to `/apps/typetees/*` return the theme's 500 page, not JSON.
- The embedded admin doesn't load.
- `curl https://<tunnel-host>/proxy/designs` fails to resolve, or returns 530.
- `curl http://127.0.0.1:20241/ready` (cloudflared metrics, when cloudflared was started by hand) shows `"readyConnections":0`.

Quick tunnels have no uptime guarantee. They can lose their edge connection while the process keeps running. Cloudflare also rate limits creating new ones (`quick tunnel provisioning failed with status 429`).

## Recovery

1. Stop `shopify app dev` (Ctrl+C).
2. Start a tunnel with backoff. It waits 10, 20, 40, 60 and 60 minutes between attempts:

   ```bash
   cd apps/typetees-customizer
   scripts/dev-tunnel.sh
   ```

   It prints the tunnel URL and the exact command to use next.
3. Run the command it prints:

   ```bash
   shopify app dev --tunnel-url https://<name>.trycloudflare.com:3460
   ```

   The CLI updates the dev app's URLs, the app proxy and the webhook subscriptions to the new host.
4. Check it: `curl -s -o /dev/null -w "%{http_code}" https://<name>.trycloudflare.com/proxy/designs` should print `400`, which means the app answered and rejected the unsigned request.

`vite.config.ts` reads the host from `SHOPIFY_APP_URL`, so a new tunnel host needs no code change.

Don't retry quick tunnels in a tight loop. That keeps the 429 going.

## Permanent alternative: a named tunnel

If quick tunnels stay unavailable, a named Cloudflare tunnel on a domain you control gives a stable hostname. It needs a free Cloudflare account and a domain on Cloudflare.

```bash
cloudflared tunnel login
cloudflared tunnel create typetees-dev
cloudflared tunnel route dns typetees-dev dev.<your-domain>
cloudflared tunnel run --url http://localhost:3460 typetees-dev
shopify app dev --tunnel-url https://dev.<your-domain>:3460
```

## End-to-end check after recovery

Run these from `apps/typetees-customizer`, against the dev store only:

```bash
npm run order:dev -- --design <designId>   # test order → webhook → print files → order metafield
npm run order:dev -- --cancel <orderId>    # cancels a test order → designs marked cancelled
```

Get a design id by adding a customized product to the cart on the dev store: it's the `_design_id` cart property. The order script creates test orders with no payment and no customer emails, and refuses to cancel orders that aren't test orders.
