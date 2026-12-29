#!/usr/bin/env bash
set -euo pipefail

UUID="sidedock@felipe"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${1:-$SRC_DIR/dist}"

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Error: falta glib-compile-schemas (paquete libglib2.0-bin)." >&2
    exit 1
fi

if ! command -v zip >/dev/null 2>&1; then
    echo "Error: falta zip." >&2
    exit 1
fi

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
PACKAGE="$OUT_DIR/$UUID.shell-extension.zip"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

install -m 644 "$SRC_DIR/extension.js" "$SRC_DIR/prefs.js" \
    "$SRC_DIR/stylesheet.css" "$SRC_DIR/metadata.json" "$STAGE/"

copy_runtime() {
    local dir="$1" pattern="$2" file rel
    while IFS= read -r -d '' file; do
        rel="${file#"$SRC_DIR/"}"
        mkdir -p "$STAGE/$(dirname "$rel")"
        install -m 644 "$file" "$STAGE/$rel"
    done < <(find "$SRC_DIR/$dir" -type f -name "$pattern" -print0)
}

copy_runtime src '*.js'
copy_runtime icons '*.svg'
copy_runtime schemas '*.xml'

# La versión se deriva del último tag de Git (semantic-release); no se edita a mano.
VERSION="$(git -C "$SRC_DIR" describe --tags --abbrev=0 2>/dev/null || true)"
if [[ -n "$VERSION" ]] && command -v python3 >/dev/null 2>&1; then
    python3 - "$STAGE/metadata.json" "$VERSION" <<'PY'
import json
import sys

path, version = sys.argv[1], sys.argv[2]
with open(path, encoding="utf-8") as fh:
    metadata = json.load(fh)
metadata["version-name"] = version
with open(path, "w", encoding="utf-8") as fh:
    json.dump(metadata, fh, ensure_ascii=False, indent=2)
    fh.write("\n")
PY
fi

glib-compile-schemas "$STAGE/schemas"

rm -f "$PACKAGE"
(cd "$STAGE" && zip -qr -X "$PACKAGE" .)

echo "Paquete generado en: $PACKAGE"
echo "Instala con: gnome-extensions install --force \"$PACKAGE\""
