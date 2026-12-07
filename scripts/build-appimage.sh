#!/usr/bin/env bash
# Builda o Omega Launcher como AppImage:
#   - Electron + aplicação (sempre)
#   - runtime Bedrock do mcpelauncher embutido (padrão; EMBED_BEDROCK=0 desliga)
#   - client IDs opcionais embutidos (OMEGA_MSA_CLIENT_ID, OMEGA_GOOGLE_CLIENT_ID,
#     OMEGA_GOOGLE_CLIENT_SECRET) para o usuário final não precisar configurar
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$ROOT_DIR/build"
APPDIR="$BUILD/OmegaLauncher.AppDir"
TOOL="${APPIMAGETOOL:-/tmp/opencode/appimagetool-x86_64.AppImage}"
OUT="$BUILD/Omega-Launcher-x86_64.AppImage"
EMBED_BEDROCK="${EMBED_BEDROCK:-1}"
MCPE="${MCPELAUNCHER_DIR:-$HOME/.local/opt/appimages/mcpelauncher}"
RUNTIME_ROOT="$APPDIR/usr/resources/runtime"

if [[ ! -x "$TOOL" ]]; then
  echo "appimagetool não encontrado em $TOOL" >&2
  echo "Baixe: curl -L -o $TOOL https://github.com/AppImage/AppImageKit/releases/download/continuous/appimagetool-x86_64.AppImage" >&2
  exit 1
fi

rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/resources/app" "$RUNTIME_ROOT/app" "$RUNTIME_ROOT/usr"

echo "[1/5] Electron..."
cp -a "$ROOT_DIR/node_modules/electron/dist/." "$APPDIR/usr/"

echo "[2/5] Aplicação..."
cp -a "$ROOT_DIR/src" "$ROOT_DIR/assets" "$ROOT_DIR/package.json" "$APPDIR/usr/resources/app/"

# ------------------------- runtime Bedrock -------------------------

flatpak_locate() {
  local ref="$1"
  flatpak --user info --show-location "$ref" 2>/dev/null \
    || flatpak info --show-location "$ref" 2>/dev/null \
    || true
}

resolve_flatpak() {
  command -v flatpak >/dev/null 2>&1 || return 1
  APP_DIR="$(flatpak_locate io.mrarm.mcpelauncher)"
  [ -n "$APP_DIR" ] && [ -d "$APP_DIR/files" ] || return 1
  APP_FILES="$APP_DIR/files"
  local ref name branch
  ref="$(sed -n 's/^runtime=//p' "$APP_DIR/metadata" | head -n 1)"
  [ -n "$ref" ] || return 1
  name="${ref%%/*}"; branch="${ref##*/}"
  RUNTIME_DIR="$(flatpak_locate "$name//$branch")"
  [ -n "$RUNTIME_DIR" ] && [ -d "$RUNTIME_DIR/files" ] || return 1
  RUNTIME_FILES="$RUNTIME_DIR/files"
  local glref gl_dir
  glref="$(flatpak --user list --runtime --columns=ref 2>/dev/null | grep '^org.freedesktop.Platform.GL.default/' | head -n 1 || true)"
  [ -z "$glref" ] && glref="$(flatpak list --runtime --columns=ref 2>/dev/null | grep '^org.freedesktop.Platform.GL.default/' | head -n 1 || true)"
  GL_FILES=""
  if [ -n "$glref" ]; then
    gl_dir="$(flatpak_locate "$glref")"
    [ -n "$gl_dir" ] && GL_FILES="$gl_dir/files"
  fi
  return 0
}

# O runtime traz a própria glibc/loader. Para processos filhos (QtWebEngine,
# msa-daemon...) usamos só as libs do runtime que não são da glibc; o processo
# principal roda pelo loader do runtime (ver src/runtime/bedrock.js).
make_shim() {
  local shim="$RUNTIME_ROOT/shim"
  local libdir="$RUNTIME_ROOT/usr/lib/x86_64-linux-gnu"
  rm -rf "$shim"; mkdir -p "$shim"
  [ -d "$libdir" ] || return 0
  local f base
  for f in "$libdir"/*.so*; do
    [ -e "$f" ] || continue
    base="$(basename "$f")"
    case "$base" in
      libc.so*|libm.so*|libdl.so*|libpthread.so*|librt.so*|libresolv.so*|libnss_*|libutil.so*|libanl.so*|libmvec.so*|ld-linux*) continue ;;
    esac
    ln -sf "../usr/lib/x86_64-linux-gnu/$base" "$shim/$base"
  done
}

echo "[3/5] Runtime Bedrock..."
if [ "$EMBED_BEDROCK" = "1" ] && resolve_flatpak; then
  echo "  fonte: Flatpak io.mrarm.mcpelauncher"
  cp -a "$APP_FILES/." "$RUNTIME_ROOT/app/"
  cp -a "$RUNTIME_FILES/." "$RUNTIME_ROOT/usr/"
  if [ -n "$GL_FILES" ] && [ -d "$GL_FILES" ]; then
    # Só as bibliotecas da extensão GL (drivers Mesa/GLVND); share/ conflita
    # com os symlinks do runtime e não é necessário para o jogo.
    for sub in lib lib64; do
      if [ -d "$GL_FILES/$sub" ]; then
        mkdir -p "$RUNTIME_ROOT/usr/$sub"
        cp -a "$GL_FILES/$sub/." "$RUNTIME_ROOT/usr/$sub/"
      fi
    done
  fi
  rm -f "$RUNTIME_ROOT/app/.ref" "$RUNTIME_ROOT/usr/.ref"
  make_shim
  echo "  runtime embutido: $(du -sh "$RUNTIME_ROOT" | cut -f1)"
elif [ -d "$MCPE/usr/lib" ]; then
  echo "  fonte: runtime local $MCPE"
  cp -a "$MCPE/usr/." "$RUNTIME_ROOT/app/"
  echo "  runtime embutido: $(du -sh "$RUNTIME_ROOT" | cut -f1)"
else
  echo "  aviso: sem runtime Bedrock; o app usará o mcpelauncher instalado"
  rmdir "$RUNTIME_ROOT/app" "$RUNTIME_ROOT/usr" 2>/dev/null || true
  rmdir "$RUNTIME_ROOT" 2>/dev/null || true
fi

# ------------------------- metadados -------------------------

echo "[4/5] AppRun e metadados..."
valid_id() { [[ "${1:-}" =~ ^[A-Za-z0-9._-]+$ ]]; }
MSA="${OMEGA_MSA_CLIENT_ID:-}"
GOOGLE_ID="${OMEGA_GOOGLE_CLIENT_ID:-}"
GOOGLE_SECRET="${OMEGA_GOOGLE_CLIENT_SECRET:-}"

{
  cat <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
export APPDIR="$HERE"
export LD_LIBRARY_PATH="$HERE/usr:${LD_LIBRARY_PATH:-}"
EOF
  valid_id "$MSA" && printf "export OMEGA_MSA_CLIENT_ID='%s'\n" "$MSA"
  valid_id "$GOOGLE_ID" && printf "export OMEGA_GOOGLE_CLIENT_ID='%s'\n" "$GOOGLE_ID"
  valid_id "$GOOGLE_SECRET" && printf "export OMEGA_GOOGLE_CLIENT_SECRET='%s'\n" "$GOOGLE_SECRET"
  cat <<'EOF'
exec "$HERE/usr/electron" "$@"
EOF
} > "$APPDIR/AppRun"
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
cp "$ROOT_DIR/assets/omega-icon.png" "$APPDIR/omega-launcher.png"

echo "[5/5] Compactando AppImage..."
cd "$BUILD"
ARCH=x86_64 "$TOOL" "$APPDIR" "$OUT"
chmod +x "$OUT"
echo "Pronto: $OUT"
ls -lh "$OUT"
