#!/usr/bin/env bash
set -euo pipefail

UUID="sidedock@felipe"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Error: falta glib-compile-schemas (paquete libglib2.0-bin)." >&2
    exit 1
fi

mkdir -p "$DEST/schemas" "$DEST/icons"

# Remove legacy flat modules from previous installs (they now live in src/).
for old in bar.js clipboard.js docker.js dockerPopup.js media.js \
    opencodeGo.js opencodeGoPopup.js ports.js portsPopup.js searchEntry.js \
    stats.js statsPopup.js volume.js weather.js weatherPopup.js; do
    rm -f "$DEST/$old"
done

for file in "$SRC_DIR"/*.js "$SRC_DIR"/metadata.json "$SRC_DIR"/stylesheet.css; do
    if [[ -f "$file" ]]; then
        install -m 644 "$file" "$DEST/$(basename "$file")"
    fi
done

if [[ -d "$SRC_DIR/src" ]]; then
    rm -rf "$DEST/src"
    while IFS= read -r -d '' file; do
        rel="${file#"$SRC_DIR/src/"}"
        mkdir -p "$DEST/src/$(dirname "$rel")"
        install -m 644 "$file" "$DEST/src/$rel"
    done < <(find "$SRC_DIR/src" -type f -name '*.js' -print0)
fi

if [[ -d "$SRC_DIR/icons" ]]; then
    while IFS= read -r -d '' file; do
        rel="${file#"$SRC_DIR/icons/"}"
        mkdir -p "$DEST/icons/$(dirname "$rel")"
        install -m 644 "$file" "$DEST/icons/$rel"
    done < <(find "$SRC_DIR/icons" -type f -name '*.svg' -print0)
fi

install -m 644 "$SRC_DIR/schemas/"*.xml "$DEST/schemas/"
glib-compile-schemas "$DEST/schemas"

echo "Sidedock instalada en: $DEST"
echo "Para probar con la sesión de desarrollo:"
echo "  make dev"
