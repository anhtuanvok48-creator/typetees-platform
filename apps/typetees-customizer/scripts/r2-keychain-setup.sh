#!/bin/bash
# Stores Cloudflare R2 credentials in the macOS login Keychain, and the
# non-secret settings in a git-ignored env file.
#
#   scripts/r2-keychain-setup.sh          PRODUCTION bucket  -> Keychain "typetees-r2-production", .env.r2
#   scripts/r2-keychain-setup.sh --dev    DEVELOPMENT bucket -> Keychain "typetees-r2-development", .env.r2-dev
#                                         (bucket typetees-development-files only; refuses the production keys)
#
# Each key is pasted into a macOS dialog with hidden input, checked for the
# right format (asked again if it's wrong), and handed to Keychain through a
# pipe. Keys are never echoed, logged, written to a file or put on a command line.
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="production"
[[ "${1:-}" == "--dev" ]] && MODE="development"
if [[ "$MODE" == "development" ]]; then
  SERVICE="typetees-r2-development"
  ENV_FILE=".env.r2-dev"
  DEFAULT_BUCKET="typetees-development-files"
  TITLE="DEVELOPMENT"
else
  SERVICE="typetees-r2-production"
  ENV_FILE=".env.r2"
  DEFAULT_BUCKET="typetees-production-files"
  TITLE="PRODUCTION"
fi

echo "Typetees: Cloudflare R2 credentials for the $TITLE bucket (stored in your macOS Keychain)"
echo

# Non-secret settings: reuse the env file if it's already there. The dev setup
# may take the (non-secret) account ID from .env.r2: same Cloudflare account.
if [[ -f "$ENV_FILE" ]] && grep -q '^R2_ACCOUNT_ID=[a-f0-9]\{32\}$' "$ENV_FILE"; then
  ACCOUNT_ID="$(sed -n 's/^R2_ACCOUNT_ID=//p' "$ENV_FILE")"
  BUCKET="$(sed -n 's/^S3_BUCKET=//p' "$ENV_FILE")"
  echo "Using account ID and bucket from $ENV_FILE (bucket: $BUCKET)."
else
  DEFAULT_ACCOUNT=""
  if [[ "$MODE" == "development" && -f .env.r2 ]]; then DEFAULT_ACCOUNT="$(sed -n 's/^R2_ACCOUNT_ID=//p' .env.r2)"; fi
  read -r -p "Cloudflare account ID (not secret; shown on the R2 overview page)${DEFAULT_ACCOUNT:+ [same as production]}: " ACCOUNT_ID
  ACCOUNT_ID="${ACCOUNT_ID:-$DEFAULT_ACCOUNT}"
  read -r -p "Bucket name [$DEFAULT_BUCKET]: " BUCKET
  BUCKET="${BUCKET:-$DEFAULT_BUCKET}"
  if ! [[ "$ACCOUNT_ID" =~ ^[a-f0-9]{32}$ ]]; then echo "That doesn't look like a Cloudflare account ID (32 characters, 0-9 and a-f)."; exit 1; fi
fi
if [[ "$MODE" == "development" && "$BUCKET" != "typetees-development-files" ]]; then
  echo "The development setup only accepts the approved bucket typetees-development-files."; exit 1
fi

# Shows a hidden-input dialog until the pasted value matches the pattern.
# Prints the value on stdout for the caller's variable only.
ask_key() {
  local label="$1" pattern="$2" hint="$3" value
  while true; do
    value="$(osascript \
      -e 'on run argv' \
      -e 'display dialog ("Paste the R2 " & item 1 of argv & " from Cloudflare (" & item 2 of argv & ").") default answer "" with hidden answer with title "Typetees R2 setup" buttons {"Cancel", "Save"} default button "Save"' \
      -e 'return text returned of result' \
      -e 'end run' "$label" "$hint" 2>/dev/null)" || { echo "Cancelled." >&2; exit 1; }
    value="$(printf '%s' "$value" | tr -d '[:space:]')"
    if [[ "$value" =~ $pattern ]]; then
      printf '%s' "$value"
      return
    fi
    osascript -e 'on run argv' \
      -e 'display dialog ("That isn'"'"'t an R2 " & item 1 of argv & ". It should be " & item 2 of argv & ". Please copy it again from Cloudflare.") with title "Typetees R2 setup" buttons {"Try again"} default button 1 with icon caution' \
      -e 'end run' "$label" "$hint" >/dev/null 2>&1 || true
  done
}

echo "A dialog will ask for the Access Key ID."
KEY_ID="$(ask_key "Access Key ID" '^[a-f0-9]{32}$' "32 characters, 0-9 and a-f")"
echo "Access Key ID received (format OK)."
echo "A dialog will ask for the Secret Access Key."
SECRET="$(ask_key "Secret Access Key" '^[a-f0-9]{64}$' "64 characters, 0-9 and a-f")"
echo "Secret Access Key received (format OK)."

# The development token must be its own: never the production key.
if [[ "$MODE" == "development" ]]; then
  prod_id="$(security find-generic-password -s typetees-r2-production -a S3_ACCESS_KEY_ID -w 2>/dev/null || true)"
  if [[ -n "$prod_id" && "$prod_id" == "$KEY_ID" ]]; then
    prod_id=""; KEY_ID=""; SECRET=""
    echo "That is the PRODUCTION Access Key ID. Create a separate R2 API token scoped to typetees-development-files."; exit 1
  fi
  prod_id=""
fi

# Hex-only values (checked above), sent to Keychain through a pipe.
printf 'add-generic-password -U -s %s -a S3_ACCESS_KEY_ID -l "Typetees R2 Access Key ID" -w %s\nadd-generic-password -U -s %s -a S3_SECRET_ACCESS_KEY -l "Typetees R2 Secret Access Key" -w %s\n' \
  "$SERVICE" "$KEY_ID" "$SERVICE" "$SECRET" | security -i >/dev/null
KEY_ID=""
SECRET=""

# Read back and check, without printing.
saved_id="$(security find-generic-password -s "$SERVICE" -a S3_ACCESS_KEY_ID -w)"
saved_secret="$(security find-generic-password -s "$SERVICE" -a S3_SECRET_ACCESS_KEY -w)"
if ! [[ "$saved_id" =~ ^[a-f0-9]{32}$ && "$saved_secret" =~ ^[a-f0-9]{64}$ ]]; then
  saved_id=""; saved_secret=""
  echo "Keychain check failed. Please run this again."; exit 1
fi
saved_id=""; saved_secret=""

umask 077
if [[ "$MODE" == "development" ]]; then
cat > "$ENV_FILE" <<CONF
# Cloudflare R2 DEVELOPMENT bucket (not secret). Keys are in the macOS Keychain,
# service "$SERVICE". Used only by the Studio dev pilots; never by \`app dev\`.
R2_ACCOUNT_ID=$ACCOUNT_ID
S3_BUCKET=$BUCKET
S3_REGION=auto
S3_PREFIX=typetees-dev/
STUDIO_MOCKUP_DEV_BUCKET=$BUCKET
CONF
else
cat > "$ENV_FILE" <<CONF
# Cloudflare R2 production bucket (not secret). Keys are in the macOS Keychain,
# service "$SERVICE". Used only by \`npm run r2:verify\`; never by \`app dev\`.
R2_ACCOUNT_ID=$ACCOUNT_ID
S3_BUCKET=$BUCKET
S3_REGION=auto
S3_PREFIX=typetees/
CONF
fi
echo
echo "Saved. Both keys are in Keychain (service $SERVICE) and passed the format check."
