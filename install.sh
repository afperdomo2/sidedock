#!/usr/bin/env bash
set -euo pipefail

UUID="rincon@felipe"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Error: falta glib-compile-schemas (paquete libglib2.0-bin)." >&2
    exit 1
fi

mkdir -p "$DEST/schemas" "$DEST/icons"

for file in "$SRC_DIR"/*.js "$SRC_DIR"/metadata.json "$SRC_DIR"/stylesheet.css; do
    if [[ -f "$file" ]]; then
        install -m 644 "$file" "$DEST/$(basename "$file")"
    fi
done

if [[ -d "$SRC_DIR/icons" ]]; then
    while IFS= read -r -d '' file; do
        rel="${file#"$SRC_DIR/icons/"}"
        mkdir -p "$DEST/icons/$(dirname "$rel")"
        install -m 644 "$file" "$DEST/icons/$rel"
    done < <(find "$SRC_DIR/icons" -type f -name '*.svg' -print0)
fi

install -m 644 "$SRC_DIR/schemas/"*.xml "$DEST/schemas/"
glib-compile-schemas "$DEST/schemas"

echo "Rincón instalada en: $DEST"
echo "Para probar en una sesión de desarrollo:"
echo "  make dev"
