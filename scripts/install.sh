#!/usr/bin/env bash
# Instala o Omega Launcher no HOME do usuário (sem sudo).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$HOME/.local/bin"
APPDIR="$HOME/.local/share/applications"
ICONDIR="$HOME/.local/share/icons/hicolor/scalable/apps"
ICONDIR128="$HOME/.local/share/icons/hicolor/128x128/apps"

mkdir -p "$BIN" "$APPDIR" "$ICONDIR" "$ICONDIR128"

cp "$ROOT/assets/omega-icon.png" "$ICONDIR128/omega-launcher.png"
cp "$ROOT/assets/omega-icon.svg" "$ICONDIR/omega-launcher.svg"

cat > "$BIN/omega-launcher" <<EOF
#!/bin/sh
# Omega Launcher — wrapper do projeto em $ROOT
exec "$ROOT/node_modules/.bin/electron" "$ROOT" "\$@"
EOF
chmod +x "$BIN/omega-launcher"

cat > "$APPDIR/omega-launcher.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Omega Launcher
Comment=Launcher retrô unificado de Minecraft Java (Prism) e Bedrock (mcpelauncher)
Exec=$BIN/omega-launcher
Icon=omega-launcher
Terminal=false
Categories=Game;
Keywords=minecraft;bedrock;java;hypixel;omega;launcher;
StartupWMClass=Omega Launcher
EOF

update-desktop-database "$APPDIR" 2>/dev/null || true
kbuildsycoca6 >/dev/null 2>&1 || true

echo "Omega Launcher instalado em: $BIN/omega-launcher"
echo "Atalho: $APPDIR/omega-launcher.desktop"
