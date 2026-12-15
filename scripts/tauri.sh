#!/usr/bin/env bash
# Arranca Tauri usando WebKitGTK del sistema o, si no está instalado,
# el prefijo local que descarga scripts/linux-deps.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_PREFIX="${NOTMILA_WEBKIT_PREFIX:-$HOME/.local/share/notmila-deps/root/usr}"

if pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  exec npx tauri "$@"
fi

if [ -d "$LOCAL_PREFIX/lib/pkgconfig" ] && [ -f "$LOCAL_PREFIX/lib/libwebkit2gtk-4.1.so" ]; then
  export PKG_CONFIG_PATH="$LOCAL_PREFIX/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
  export LD_LIBRARY_PATH="$LOCAL_PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export WEBKIT_EXEC_PATH="$LOCAL_PREFIX/lib/webkit2gtk-4.1"
  export WEBKIT_INJECTED_BUNDLE_PATH="$LOCAL_PREFIX/lib/webkit2gtk-4.1/injected-bundle"
  export XDG_DATA_DIRS="$LOCAL_PREFIX/share:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
  export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-Wl,-rpath,$LOCAL_PREFIX/lib"
  exec npx tauri "$@"
fi

cat >&2 <<'EOF'
Falta WebKitGTK 4.1, que Tauri necesita para dibujar la ventana.

En Arch Linux:
  sudo pacman -S webkit2gtk-4.1

En Debian/Ubuntu:
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev

Después vuelve a ejecutar: npm run tauri:dev
EOF
exit 1
