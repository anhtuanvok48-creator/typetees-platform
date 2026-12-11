#!/bin/bash
# Double-clickable launcher (macOS Terminal) for r2-keychain-setup.sh.
cd "$(dirname "$0")/.." && ./scripts/r2-keychain-setup.sh
echo; read -r -p "Press Enter to close this window." _
