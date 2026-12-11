#!/bin/bash
# Stores the Cloudflare R2 credentials for the PRODUCTION bucket in the macOS
# login Keychain, and the non-secret settings in .env.r2 (git-ignored).
#
# Each key is pasted into a macOS dialog with hidden input, checked for the
# right format (asked again if it's wrong), and handed to Keychain through a
# pipe. Keys are never echoed, logged, written to a file or put on a command line.
set -euo pipefail
cd "$(dirname "$0")/.."
SERVICE="typetees-r2-production"

echo "Typetees: Cloudflare R2 credentials (stored in your macOS Keychain)"
echo

# Non-secret settings: reuse .env.r2 if it's already there.
if [[ -f .env.r2 ]] && grep -q '^R2_ACCOUNT_ID=[a-f0-9]\{32\}$' .env.r2; then
  ACCOUNT_ID="$(sed -n 's/^R2_ACCOUNT_ID=//p' .env.r2)"
  BUCKET="$(sed -n 's/^S3_BUCKET=//p' .env.r2)"
  echo "Using account ID and bucket from .env.r2 (bucket: $BUCKET)."
else
  read -r -p "Cloudflare account ID (not secret; shown on the R2 overview page): " ACCOUNT_ID
  read -r -p "Bucket name [typetees-production-files]: " BUCKET
  BUCKET="${BUCKET:-typetees-production-files}"
  if ! [[ "$ACCOUNT_ID" =~ ^[a-f0-9]{32}$ ]]; then echo "That doesn't look like a Cloudflare account ID (32 characters, 0-9 and a-f)."; exit 1; fi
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
cat > .env.r2 <<CONF
# Cloudflare R2 production bucket (not secret). Keys are in the macOS Keychain,
# service "$SERVICE". Used only by \`npm run r2:verify\`; never by \`app dev\`.
R2_ACCOUNT_ID=$ACCOUNT_ID
S3_BUCKET=$BUCKET
S3_REGION=auto
S3_PREFIX=typetees/
CONF
echo
echo "Saved. Both keys are in Keychain (service $SERVICE) and passed the format check."
