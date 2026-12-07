#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-x64}
dir="build/corpora/broadcast-multiply/$arch"
mkdir -p "$dir"
for mode in native 0 1 affine; do
  if [ "$mode" = native ]; then set -- --enable simd; else set -- --disable simd --transform ./transform; fi
  AS_SIMD_TARGET=$arch AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_BROADCAST_MULTIPLY=$mode \
    node_modules/.bin/asc corpora/broadcast-multiply/index.ts --config none -O3 \
    --exportRuntime "$@" -o "$dir/$mode.wasm"
done
node corpora/check.mjs "$dir/native.wasm" "$dir/0.wasm" "$dir/1.wasm" "$dir/affine.wasm"
node corpora/broadcast-multiply/check.mjs "$dir/native.wasm" "$dir/0.wasm" "$dir/1.wasm" "$dir/affine.wasm"
