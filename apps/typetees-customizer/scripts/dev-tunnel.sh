#!/usr/bin/env bash
# Starts a Cloudflare quick tunnel for `shopify app dev`, with backoff when
# Cloudflare rate limits new quick tunnels (HTTP 429). Leaves the tunnel running
# and prints the `shopify app dev` command that uses it.
#
#   scripts/dev-tunnel.sh            # port 3460
#   PORT=3470 scripts/dev-tunnel.sh
#
# Waits 0, 10, 20, 40, 60, 60 minutes between attempts (about 3 hours), then gives up.
set -u
PORT="${PORT:-3460}"
LOG="${TMPDIR:-/tmp}/typetees-tunnel-$PORT.log"
CLOUDFLARED="$(command -v cloudflared || true)"
# Fall back to the copy Shopify CLI downloads (Homebrew or npm global install).
[ -z "$CLOUDFLARED" ] && CLOUDFLARED="$(npm root -g 2>/dev/null)/@shopify/cli/bin/cloudflared"
[ -x "$CLOUDFLARED" ] || { echo "cloudflared not found. Install it (brew install cloudflared) or run shopify app dev once."; exit 1; }

for wait in 0 600 1200 2400 3600 3600; do
  if [ "$wait" -gt 0 ]; then echo "Retrying in $((wait / 60)) min…"; sleep "$wait"; fi
  "$CLOUDFLARED" tunnel --no-autoupdate --protocol http2 --url "http://localhost:$PORT" >"$LOG" 2>&1 &
  CF=$!
  for _ in $(seq 1 30); do
    if grep -q "Registered tunnel connection" "$LOG"; then
      URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1)"
      echo "Tunnel up: $URL (cloudflared pid $CF, log $LOG)"
      echo "Now run, from apps/typetees-customizer:"
      echo "  shopify app dev --tunnel-url $URL:$PORT"
      exit 0
    fi
    kill -0 "$CF" 2>/dev/null || break
    sleep 2
  done
  kill "$CF" 2>/dev/null
  echo "$(date +%H:%M) attempt failed: $(tail -1 "$LOG")"
done
echo "Gave up. Cloudflare quick tunnels are unavailable; use a named tunnel (see docs/DEV_TUNNEL.md)."
exit 1
