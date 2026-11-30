#!/bin/sh
set -e

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
SUBMODULE_DIR="$ROOT_DIR/vendor/key2pdf"
VENDOR_DIR="$ROOT_DIR/source_code/vendor"

SRC_BUNDLE="$SUBMODULE_DIR/dist/key2pdf.bundle.js"
DST_BUNDLE="$VENDOR_DIR/key2pdf.bundle.js"
SRC_NOTICE="$SUBMODULE_DIR/THIRD_PARTY_NOTICES.md"
DST_NOTICE="$VENDOR_DIR/THIRD_PARTY_NOTICES.md"

if [ ! -f "$SRC_BUNDLE" ]; then
  echo "[sync_key2pdf] Missing submodule bundle: $SRC_BUNDLE" >&2
  echo "[sync_key2pdf] Run 'git submodule update --init --recursive' first." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  cmp -s "$SRC_BUNDLE" "$DST_BUNDLE" || {
    echo "[sync_key2pdf] Out of sync: $DST_BUNDLE differs from $SRC_BUNDLE" >&2
    exit 1
  }
  cmp -s "$SRC_NOTICE" "$DST_NOTICE" || {
    echo "[sync_key2pdf] Out of sync: $DST_NOTICE differs from $SRC_NOTICE" >&2
    exit 1
  }
  echo "[sync_key2pdf] OK: vendor bundle matches submodule."
  exit 0
fi

mkdir -p "$VENDOR_DIR"
cp "$SRC_BUNDLE" "$DST_BUNDLE"
cp "$SRC_NOTICE" "$DST_NOTICE"
echo "[sync_key2pdf] Synced key2pdf bundle from submodule."
