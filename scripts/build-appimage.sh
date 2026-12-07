#!/usr/bin/env bash
# Builda o Omega Launcher como AppImage:
# Electron + app. O runtime Bedrock do mcpelauncher é opcional (MCPELAUNCHER_DIR).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$ROOT/build"
APPDIR="$BUILD/OmegaLauncher.AppDir"
TOOL="${APPIMAGETOOL:-/tmp/opencode/appimagetool-x86_64.AppImage}"
MCPE="${MCPELAUNCHER_DIR:-/home/alvaro/.local/opt/appimages/mcpelauncher}"

if [[ ! -x "$TOOL" ]]; then
  echo "appimagetool não encontrado em $TOOL" >&2
  echo "Baixe: curl -L -o $TOOL https://github.com/AppImage/AppImageKit/releases/download/continuous/appimagetool-x86_64.AppImage" >&2
  exit 1
fi

rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/resources/app" "$APPDIR/usr/resources/runtime"

echo "[1/5] Electron..."
cp -a "$ROOT/node_modules/electron/dist/." "$APPDIR/usr/"

echo "[2/5] Aplicação..."
cp -a "$ROOT/src" "$ROOT/assets" "$ROOT/package.json" "$APPDIR/usr/resources/app/"

echo "[3/5] Runtime Bedrock (opcional)..."
if [[ -d "$MCPE/usr/lib" ]]; then
  cp -a "$MCPE/usr/bin/mcpelauncher-client" "$APPDIR/usr/resources/runtime/"
  cp -a "$MCPE/usr/bin/mcpelauncher-extract" "$APPDIR/usr/resources/runtime/"
  cp -a "$MCPE/usr/lib" "$APPDIR/usr/resources/runtime/lib"
  cp -a "$MCPE/usr/share/mcpelauncher" "$APPDIR/usr/resources/runtime/share"
  echo "  runtime embutido de $MCPE"
else
  echo "  sem runtime local em $MCPE; o app usará o mcpelauncher instalado (Flatpak)"
fi

echo "[4/5] AppRun e metadados..."
cat > "$APPDIR/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
export APPDIR="$HERE"
export LD_LIBRARY_PATH="$HERE/usr:${LD_LIBRARY_PATH:-}"
exec "$HERE/usr/electron" "$@"
EOF
chmod +x "$APPDIR/AppRun"

cat > "$APPDIR/omega-launcher.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Version=1.0
Name=Omega Launcher
Comment=Launcher retrô unificado de Minecraft Java (Prism) e Bedrock (mcpelauncher)
Exec=AppRun
Icon=omega-launcher
Terminal=false
Categories=Game;
Keywords=minecraft;bedrock;java;omega;launcher;
EOF
cp "$ROOT/assets/omega-icon.png" "$APPDIR/omega-launcher.png"

echo "[5/5] Compactando AppImage..."
cd "$BUILD"
ARCH=x86_64 "$TOOL" "$APPDIR" "$BUILD/Omega-Launcher-x86_64.AppImage"
chmod +x "$BUILD/Omega-Launcher-x86_64.AppImage"
echo "Pronto: $BUILD/Omega-Launcher-x86_64.AppImage"
ls -lh "$BUILD/Omega-Launcher-x86_64.AppImage"
