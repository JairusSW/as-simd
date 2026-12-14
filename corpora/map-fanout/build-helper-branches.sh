#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/map-fanout/fingerprint-helpers
arch=${1:-$(node -p 'process.arch')}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
src=corpora/map-fanout/fingerprint.ts
for engine in v8 jsc wago; do
  dir="$out/$arch-$engine"
  mkdir -p "$dir"
  node_modules/.bin/asc "$src" --config none --enable simd -O3 --use HAND=1 --use SHIFTED=0 \
    --exportRuntime -o "$dir/plain.wasm"
  for profile in prior packed; do
    branches=0
    if [ "$profile" = packed ]; then branches=1; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_HELPER_BRANCHES="$branches" \
      node_modules/.bin/asc "$src" --config none --disable simd -O3 --use HAND=1 --use SHIFTED=0 \
      --transform ./transform --exportRuntime -o "$dir/$profile.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
  done
  runtime=node
  if [ "$engine" = jsc ]; then runtime=bun; fi
  "$runtime" corpora/map-fanout/check.mjs --owned-memory "$dir/plain.wasm" "$dir/prior.wasm" "$dir/packed.wasm"
done
node corpora/lane-clamp/check-saturated-threshold.mjs "$out/input.bin"
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
AS_SIMD_STREAM_SWEEP_BYTES=65536 "$out/wago-build/wago" "$out/$arch-wago" "$out/input.bin" check \
  "$revision" map-fingerprint-helpers
