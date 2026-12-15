#!/usr/bin/env bash
# Descarga WebKitGTK 4.1 y sus dependencias pequeñas en un prefijo de usuario.
# Es solo un plan B para equipos sin permisos de root; lo normal es instalar
# webkit2gtk-4.1 con el gestor de paquetes del sistema.
set -euo pipefail

if ! command -v pacman >/dev/null 2>&1; then
  echo "Este script es para Arch Linux. Instala webkit2gtk-4.1 con tu gestor de paquetes." >&2
  exit 1
fi

PREFIX="${NOTMILA_WEBKIT_PREFIX:-$HOME/.local/share/notmila-deps}"
ROOT="$PREFIX/root/usr"
mkdir -p "$PREFIX/pkgs" "$ROOT"

if pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  echo "webkit2gtk-4.1 ya está instalado en el sistema."
  exit 0
fi

for pkg in webkit2gtk-4.1 harfbuzz-icu hyphen libmanette woff2 xdg-dbus-proxy; do
  url="$(pacman -Sp --print-format '%l' "$pkg" 2>/dev/null | head -n1)"
  if [ -z "$url" ]; then
    url="$(pacman -Sp "$pkg" 2>/dev/null | head -n1)"
  fi
  if [ -z "$url" ]; then
    echo "No se pudo resolver el paquete $pkg." >&2
    exit 1
  fi
  file="$PREFIX/pkgs/${url##*/}"
  if [ ! -f "$file" ]; then
    echo "Descargando ${url##*/}…"
    curl -fL --retry 2 -o "$file" "$url"
  fi
  bsdtar -xf "$file" -C "$ROOT"
done

# Los .pc de Arch apuntan a /usr; los redirigimos al prefijo local.
while IFS= read -r pc; do
  sed -i "s|^prefix=/usr|prefix=$ROOT|; s|^libdir=/usr/lib|libdir=$ROOT/lib|" "$pc"
done < <(grep -rl '^prefix=/usr' "$ROOT/lib/pkgconfig" 2>/dev/null || true)

echo
echo "Dependencias locales listas en: $ROOT"
echo "Ahora puedes ejecutar: npm run tauri:dev"
