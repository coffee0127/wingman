#!/usr/bin/env bash
# Builds a standalone wingman binary using Node SEA (Single Executable Application).
# Output: release/wingman — end users need no Node.js/npm, only the Copilot CLI in PATH.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

OUT_DIR="release"
BUNDLE="dist/wingman.cjs"
BLOB="dist/sea-prep.blob"
BINARY="$OUT_DIR/wingman"

echo "==> Bundling with esbuild"
node scripts/sync-version.mjs
npx esbuild src/cli.ts \
  --bundle \
  --platform=node \
  --format=cjs \
  --target=node22 \
  --outfile="$BUNDLE"

echo "==> Generating SEA blob"
cat > dist/sea-config.json <<EOF
{
  "main": "$BUNDLE",
  "output": "$BLOB",
  "disableExperimentalSEAWarning": true
}
EOF
node --experimental-sea-config dist/sea-config.json

echo "==> Injecting blob into node binary"
mkdir -p "$OUT_DIR"
cp "$(command -v node)" "$BINARY"

if [[ "$(uname)" == "Darwin" ]]; then
  codesign --remove-signature "$BINARY"
fi

npx postject "$BINARY" NODE_SEA_BLOB "$BLOB" \
  --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2 \
  $([[ "$(uname)" == "Darwin" ]] && echo "--macho-segment-name NODE_SEA")

if [[ "$(uname)" == "Darwin" ]]; then
  codesign --sign - "$BINARY"
fi

chmod +x "$BINARY"
echo "==> Done: $BINARY ($(du -h "$BINARY" | cut -f1))"
"$BINARY" help
