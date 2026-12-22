#!/usr/bin/env bash
set -euo pipefail

UUID="rincon@felipe"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Error: falta glib-compile-schemas (paquete libglib2.0-bin)." >&2
    exit 1
fi

mkdir -p "$DEST/schemas"

for file in metadata.json extension.js bar.js media.js stats.js stylesheet.css; do
    if [[ -f "$SRC_DIR/$file" ]]; then
        install -m 644 "$SRC_DIR/$file" "$DEST/$file"
    fi
done

install -m 644 "$SRC_DIR/schemas/"*.xml "$DEST/schemas/"
glib-compile-schemas "$DEST/schemas"

echo "Rincón instalada en: $DEST"
echo "Para probar en una sesión de desarrollo:"
echo "  dbus-run-session gnome-shell --devkit --wayland"
echo "Y dentro de la sesión:"
echo "  gnome-extensions enable $UUID"
