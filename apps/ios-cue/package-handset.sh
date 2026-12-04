#!/bin/bash
set -euo pipefail
root="${ROOKIE_CUE_HANDSET_ROOT:-$SRCROOT/../../apps/web/dist/handset}"
output="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/Handset"
mkdir -p "$output"
for name in index.html controller.js control.css font.woff2 sight.svg badge.svg; do
  if [[ ! -f "$root/$name" ]]; then echo "Build the ROOKIE game with pnpm build before building the iPhone controller." >&2; exit 1; fi
  install -m 644 "$root/$name" "$output/$name"
done
printf '%s' '{"secureOrigin":"","fingerprint":"","label":""}' > "$output/connection.json"
printf '%s' '{"entries":[{"url":"controller.js"},{"url":"control.css"},{"url":"font.woff2"},{"url":"sight.svg"},{"url":"badge.svg"},{"url":"connection.json"}]}' > "$output/offline.json"
