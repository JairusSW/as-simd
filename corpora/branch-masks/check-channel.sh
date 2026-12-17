#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

case "${1:-}" in
  ordered) fixture=channel-order; kind=ordered ;;
  "") fixture=channel-label; kind= ;;
  *) exit 2 ;;
esac

out="build/$fixture-check"
entry="corpora/branch-masks/$fixture.ts"
asc=./node_modules/.bin/asc
mkdir -p "$out"
"$asc" "$entry" --config none -O3 --enable simd -o "$out/plain.wasm"
"$asc" "corpora/branch-masks/$fixture-hand.ts" --config none -O3 --enable simd -o "$out/hand.wasm"
AS_SIMD_CHANNEL_THRESHOLDS=1 AS_SIMD_CHANNEL_BIAS=0 \
  "$asc" "$entry" --config none -O3 --enable simd --transform ./transform -o "$out/auto.wasm"
AS_SIMD_CHANNEL_THRESHOLDS=1 AS_SIMD_CHANNEL_BIAS=0 AS_SIMD_UNROLL=0 \
  "$asc" "$entry" --config none -O3 --enable simd --transform ./transform -o "$out/fold.wasm"
for mode in 0 1; do
  AS_SIMD_CHANNEL_THRESHOLDS=$mode \
    "$asc" "$entry" --config none -O3 --disable simd --transform ./transform -o "$out/swar-$mode.wasm"
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/swar-$mode.wasm"
done
node corpora/branch-masks/check-channel-label.mjs "$out" "$kind"
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/auto.wasm" "$out/swar-1.wasm"
