#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
input=${1:?corpus bytes}
runner=${2:?Wago stream runner}
out=build/bitwise-end-tiles/cohort
mkdir -p "$out"
asc=node_modules/.bin/asc
compile() {
  source=$1
  shift
  "$asc" "corpora/$source/index.ts" --config none --enable simd -O3 --exportRuntime "$@"
}
compile applications -o "$out/plain.wasm"
compile handwritten -o "$out/hand.wasm"
export AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago
for profile in control endtiles4 paired4; do
  case "$profile" in
    control) mode=0 ;;
    endtiles4) mode=4 ;;
    paired4) mode=paired4 ;;
  esac
  AS_SIMD_BITWISE_END_TILES="$mode" compile applications --transform ./transform \
    -o "$out/$profile.wasm" -t "$out/$profile.wat"
done
unset AS_SIMD_BITWISE_END_TILES
compile applications --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/endtiles4.wasm" "$out/paired4.wasm" "$out/auto.wasm"
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/endtiles4.wasm" "$out/paired4.wasm" "$out/auto.wasm"

export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=16777216
for size in 65536 131072 1048576; do
  for order in forward reverse; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 end-tiles-cohort > "$out/$order-$size.jsonl"
  done
done
