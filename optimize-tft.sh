#!/usr/bin/env bash
set -euo pipefail

CONFIG_DIR="$HOME/Library/Application Support/Epic/TFT/Saved/Config/MacClient"
GUS="$CONFIG_DIR/GameUserSettings.ini"
ENG="$CONFIG_DIR/Engine.ini"

PRESET="balanced"
FPS_INT=60
WITH_ENGINE=0
RESTORE=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --preset) PRESET="${2:-balanced}"; shift 2 ;;
    --fps) FPS_INT="${2:-60}"; shift 2 ;;
    --engine) WITH_ENGINE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --restore) RESTORE=1; shift ;;
    -h|--help)
      echo "Cach dung:"
      echo "  $0 [--preset balanced|max-fps] [--fps 60] [--engine] [--dry-run]"
      echo "  $0 --restore"
      exit 0 ;;
    *) echo "Khong hieu tham so: $1"; exit 1 ;;
  esac
done

if [[ ! -f "$GUS" ]]; then
  echo "Khong tim thay: $GUS"
  echo "Hay mo TFT it nhat 1 lan tren may nay roi chay lai script."
  exit 1
fi

if [[ "$RESTORE" -eq 1 ]]; then
  restored=0
  if [[ -f "$GUS.bak" ]]; then
    if [[ "$DRY_RUN" -eq 1 ]]; then
      echo "[dry-run] Se khoi phuc GameUserSettings.ini.bak -> GameUserSettings.ini"
    else
      cp "$GUS.bak" "$GUS"
      echo "Da khoi phuc GameUserSettings.ini"
    fi
    restored=1
  fi
  if [[ -f "$ENG.bak" ]]; then
    if [[ "$DRY_RUN" -eq 1 ]]; then
      echo "[dry-run] Se khoi phuc Engine.ini.bak -> Engine.ini"
    else
      cp "$ENG.bak" "$ENG"
      echo "Da khoi phuc Engine.ini"
    fi
    restored=1
  fi
  if [[ "$restored" -eq 0 ]]; then
    echo "Khong tim thay file backup (.bak) nao."
  fi
  exit 0
fi

case "$PRESET" in
  balanced) RES_X=1920; RES_Y=1080; SCALE=50 ;;
  max-fps)  RES_X=1280; RES_Y=720;  SCALE=40 ;;
  *) echo "Preset khong hop le: $PRESET (chon balanced hoac max-fps)"; exit 1 ;;
esac
FPS="${FPS_INT}.000000"

TMP_GUS="$(mktemp)"
trap 'rm -f "$TMP_GUS"' EXIT

RES_X="$RES_X" RES_Y="$RES_Y" SCALE="$SCALE" FPS="$FPS" perl -pe '
  s/^FrameRateLimit=.*/FrameRateLimit=$ENV{FPS}/;
  s/^bUseVSync=.*/bUseVSync=False/;
  s/^ResolutionSizeX=.*/ResolutionSizeX=$ENV{RES_X}/;
  s/^ResolutionSizeY=.*/ResolutionSizeY=$ENV{RES_Y}/;
  s/^sg\.ResolutionQuality=.*/sg.ResolutionQuality=$ENV{SCALE}/;
  s/^(sg\.(?:ViewDistance|AntiAliasing|Shadow|GlobalIllumination|Reflection|PostProcess|Texture|Effects|Foliage|Shading|Landscape)Quality)=.*/$1=0/;
  if (/^GraphicsSettings=/) {
    s/bPerformanceMode=(?:True|False)/bPerformanceMode=True/;
    s/bDynamicShadowsEnabled=(?:True|False)/bDynamicShadowsEnabled=False/;
    s/QualitySettingPreset=\d+/QualitySettingPreset=0/;
    s/RenderResolutionScale=\d+/RenderResolutionScale=$ENV{SCALE}/;
    s/AutomaticGraphicsMode=\d+/AutomaticGraphicsMode=0/;
    s/PreferredFrameRateLimit=[0-9.]+/PreferredFrameRateLimit=$ENV{FPS}/;
  }
' "$GUS" > "$TMP_GUS"

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] Thay doi GameUserSettings.ini (preset: $PRESET -> ${RES_X}x${RES_Y}, scale ${SCALE}%, ${FPS_INT} FPS):"
  diff -u "$GUS" "$TMP_GUS" || true
else
  [[ ! -f "$GUS.bak" ]] && cp "$GUS" "$GUS.bak" && echo "Da backup -> $GUS.bak"
  cp "$TMP_GUS" "$GUS"
  echo "Da toi uu GameUserSettings.ini (preset: $PRESET -> ${RES_X}x${RES_Y}, scale ${SCALE}%, ${FPS_INT} FPS, VSync Off)"
fi

if [[ "$WITH_ENGINE" -eq 1 && -f "$ENG" ]]; then
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] Se them block [SystemSettings] vao Engine.ini"
  else
    [[ ! -f "$ENG.bak" ]] && cp "$ENG" "$ENG.bak" && echo "Da backup -> $ENG.bak"
    perl -0777 -i -pe 's/\n?; BEGIN TFT-OPT.*?; END TFT-OPT\n?//gs' "$ENG"
    cat <<'EOF' >> "$ENG"

; BEGIN TFT-OPT
[SystemSettings]
r.VSync=0
r.BloomQuality=0
r.MotionBlurQuality=0
r.DepthOfFieldQuality=0
r.AmbientOcclusionLevels=0
r.ShadowQuality=0
r.Fog=0
r.LensFlareQuality=0
; END TFT-OPT
EOF
    echo "Da them toi uu [SystemSettings] vao Engine.ini"
  fi
fi

if [[ "$DRY_RUN" -eq 0 ]]; then
  echo "Xong! Hay tat TFT (neu dang mo) roi vao game test."
fi
