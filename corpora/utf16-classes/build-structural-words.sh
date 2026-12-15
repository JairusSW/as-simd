#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${1:-build/utf16-structural-words}
mkdir -p "$out"
asc=node_modules/.bin/asc
source=corpora/utf16-classes/structural-words.ts
"$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$out/plain.wasm"
for profile in control count mask; do
  equality=1
  count=1
  if [ "$profile" = control ]; then equality=0; fi
  if [ "$profile" = mask ]; then count=0; fi
  AS_SIMD_TARGET="${AS_SIMD_TARGET:-arm64}" AS_SIMD_ENGINE="${AS_SIMD_ENGINE:-v8}" \
    AS_SIMD_LANE_EQUALITY="$equality" AS_SIMD_RANGE_POPCOUNT="$count" \
    "$asc" "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform \
    -o "$out/$profile.wasm" -t "$out/$profile.wat"
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
done
node corpora/utf16-classes/check-structural.mjs "$out"/*.wasm
if cmp -s "$out/control.wasm" "$out/count.wasm" || cmp -s "$out/control.wasm" "$out/mask.wasm"; then
  echo "Expected both variants to fold equality sets" >&2
  exit 1
fi
scratch="$out/scratch"
mkdir -p "$scratch"
for mode in 0 1; do
  AS_SIMD_TARGET="${AS_SIMD_TARGET:-arm64}" AS_SIMD_ENGINE="${AS_SIMD_ENGINE:-v8}" \
    AS_SIMD_LANE_EQUALITY="$mode" AS_SIMD_RANGE_POPCOUNT=1 \
    "$asc" corpora/utf16-classes/structural-scratch.ts --config none --disable simd --exportRuntime \
    -O3 --transform ./transform -o "$scratch/$mode.wasm"
done
node corpora/utf16-classes/check-structural-scratch.mjs "$scratch/0.wasm" "$scratch/1.wasm"
