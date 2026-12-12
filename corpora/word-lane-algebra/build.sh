#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
dir="build/word-lane-algebra/$arch"
asc=node_modules/.bin/asc
mkdir -p "$dir"
for profile in plain hand; do
  source=corpora/applications/index.ts
  if [ "$profile" = hand ]; then source=corpora/handwritten/index.ts; fi
  "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$dir/$profile.wasm"
done
"$asc" corpora/word-lane-algebra/edges.ts --config none --runtime stub --exportRuntime \
  --enable simd -O3 -o "$dir/edge-plain.wasm"
for profile in control core compare all; do
  mode=$profile
  case "$mode" in control) mode=0;; all) mode=1;; esac
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LANE_ALGEBRA="$mode" "$asc" corpora/applications/index.ts \
    --config none --disable simd --exportRuntime -O3 --transform ./transform \
    -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LANE_ALGEBRA="$mode" "$asc" corpora/word-lane-algebra/edges.ts \
    --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
    -o "$dir/edge-$profile.wasm" -t "$dir/edge-$profile.wat"
done
AS_SIMD_TARGET="$arch" AS_SIMD_WORD_UNIFORM_EXTREMA=1 "$asc" corpora/word-lane-algebra/edges.ts \
  --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
  -o "$dir/edge-uniform-extrema.wasm"
if cmp -s "$dir/edge-all.wasm" "$dir/edge-uniform-extrema.wasm"; then
  echo "Expected uniform extrema to change the packed lane code" >&2
  exit 1
fi
AS_SIMD_TARGET="$arch" AS_SIMD_WORD_UNIFORM_SATURATION=1 "$asc" corpora/word-lane-algebra/edges.ts \
  --config none --runtime stub --exportRuntime --disable simd -O3 --transform ./transform \
  -o "$dir/edge-uniform-saturation.wasm"
if cmp -s "$dir/edge-all.wasm" "$dir/edge-uniform-saturation.wasm"; then
  echo "Expected uniform saturation to change the packed lane code" >&2
  exit 1
fi
(
  unset AS_SIMD_WORD_LANE_ALGEBRA
  AS_SIMD_TARGET="$arch" "$asc" corpora/applications/index.ts --config none \
    --disable simd --exportRuntime -O3 --transform ./transform -o "$dir/default.wasm"
)
cmp "$dir/default.wasm" "$dir/all.wasm"
node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/core.wasm" "$dir/compare.wasm" "$dir/all.wasm"
node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/all.wasm"
node corpora/word-lane-algebra/check.mjs "$dir"/edge-*.wasm
