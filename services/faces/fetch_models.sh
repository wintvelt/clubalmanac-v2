#!/bin/sh
# WP43 §A2: de twee modellen uit opencv/opencv_zoo, op sha256 gecontroleerd,
# met hun LICENSE. Doel: $1 (standaard: models/ naast dit script, niet in git).
# Gebruikt door de build van de image en lokaal voor de tests.
set -eu

DEST="${1:-$(dirname "$0")/models}"
BASE="https://github.com/opencv/opencv_zoo/raw/main/models"
RAW="https://raw.githubusercontent.com/opencv/opencv_zoo/main/models"
mkdir -p "$DEST"

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

fetch() { # pad, bestand, hash
  out="$DEST/$2"
  if [ ! -f "$out" ] || [ "$(sha256 "$out")" != "$3" ]; then
    curl -sSfL --retry 3 -o "$out.part" "$BASE/$1/$2"
    mv "$out.part" "$out"
  fi
  got="$(sha256 "$out")"
  if [ "$got" != "$3" ]; then
    echo "fetch_models: verkeerde hash voor $2" >&2
    rm -f "$out"
    exit 1
  fi
}

fetch face_detection_yunet face_detection_yunet_2023mar.onnx 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4
fetch face_recognition_sface face_recognition_sface_2021dec.onnx 0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79
# De licenties ook op hash: wat er in de image staat, is wat er gecontroleerd is.
fetch_raw() { # pad, doelnaam, hash
  out="$DEST/$2"
  curl -sSfL --retry 3 -o "$out.part" "$RAW/$1"
  mv "$out.part" "$out"
  if [ "$(sha256 "$out")" != "$3" ]; then
    echo "fetch_models: verkeerde hash voor $2" >&2
    rm -f "$out"
    exit 1
  fi
}

fetch_raw face_detection_yunet/LICENSE LICENSE-yunet c83b8120c50ccbd4c4f96edf53141bdd566ebb8f8e9227e415326aa1b1aba958
fetch_raw face_recognition_sface/LICENSE LICENSE-sface cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30
echo "fetch_models: klaar in $DEST"
