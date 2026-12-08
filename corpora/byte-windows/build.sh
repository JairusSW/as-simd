#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
target=${1:-x64}
out="build/corpora/byte-windows/$target"
asc=node_modules/.bin/asc
mkdir -p "$out"
"$asc" corpora/byte-windows/index.ts --config none --enable simd -O3 \
  --exportRuntime -o "$out/native.wasm"
for profile in control extrema direct window hand; do
  extrema=0
  window=0
  source=index
  case "$profile" in
    extrema) extrema=1;;
    direct) extrema=1; window=direct;;
    window) extrema=1; window=1;;
    hand) source=hand;;
  esac
  AS_SIMD_TARGET="$target" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_IMMEDIATE_OFFSETS=1 \
    AS_SIMD_WORD_BYTE_EXTREMA="$extrema" AS_SIMD_WORD_WINDOWS="$window" \
    AS_SIMD_WORD_BROADCAST_MULTIPLY=off \
    "$asc" "corpora/byte-windows/$source.ts" --config none --disable simd -O3 \
    --exportRuntime --transform ./transform -o "$out/$profile.wasm"
done
node corpora/check.mjs "$out/native.wasm" "$out/control.wasm" "$out/extrema.wasm" "$out/direct.wasm" "$out/window.wasm" "$out/hand.wasm"
