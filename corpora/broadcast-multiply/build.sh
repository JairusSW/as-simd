#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-x64}
dir="build/corpora/broadcast-multiply/$arch"
mkdir -p "$dir"
for mode in native 0 1 affine residual; do
  if [ "$mode" = native ]; then set -- --enable simd; else set -- --disable simd --transform ./transform; fi
  AS_SIMD_TARGET=$arch AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_BROADCAST_MULTIPLY=$mode \
    node_modules/.bin/asc corpora/broadcast-multiply/index.ts --config none -O3 \
    --exportRuntime "$@" -o "$dir/$mode.wasm"
done
node corpora/check.mjs "$dir/native.wasm" "$dir/0.wasm" "$dir/1.wasm" "$dir/affine.wasm" "$dir/residual.wasm"
node corpora/broadcast-multiply/check.mjs "$dir/native.wasm" "$dir/0.wasm" "$dir/1.wasm" "$dir/affine.wasm" "$dir/residual.wasm"

for mode in 0 residual; do
  AS_SIMD_TARGET=$arch AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_BROADCAST_MULTIPLY=$mode \
    node_modules/.bin/asc corpora/broadcast-multiply/scratch.ts --config none --disable simd \
    --runtime stub -O3 --transform ./transform -o "$dir/scratch-$mode.wasm"
done
node corpora/broadcast-multiply/check-scratch.mjs "$dir/scratch-0.wasm" "$dir/scratch-residual.wasm"
