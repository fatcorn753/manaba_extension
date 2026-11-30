#!/bin/sh
set -e

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
SOURCE_DIR="$ROOT_DIR/source_code"
DIST_DIR="$ROOT_DIR/dist"

VERSION=$(grep '"version"' "$SOURCE_DIR/manifest.json" | sed -E 's/.*"version": "([^"]+)".*/\1/')
VERSION_UNDERSCORE=$(echo "$VERSION" | tr '.' '_')
ZIP_FILE="$DIST_DIR/manaba_extension_v${VERSION_UNDERSCORE}.zip"

if [ -f "$ROOT_DIR/vendor/key2pdf/dist/key2pdf.bundle.js" ]; then
  sh "$SCRIPT_DIR/sync_key2pdf.sh"
fi

mkdir -p "$DIST_DIR"

echo "[Packager] Packaging extension v${VERSION} into ${ZIP_FILE}..."
(cd "$SOURCE_DIR" && zip -FS -r "$ZIP_FILE" . -x "*.DS_Store" "*__MACOSX*" "*.git*")

ZIP_SIZE=$(ls -lh "$ZIP_FILE" | awk '{print $5}')
echo "[Packager] Package created: $ZIP_FILE ($ZIP_SIZE)"
