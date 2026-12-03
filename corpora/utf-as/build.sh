#!/bin/sh
set -eu
# Reproduce the conversion modules recorded before grouped vector packing.
export AS_SIMD_PACK_PREFIX=0 AS_SIMD_BATCH_COUNTS=0
cd "$(dirname "$0")/../.."
src=${UTF_AS_DIR:-../utf-as}/assembly/utf/utf8.ts
mkdir -p build/corpora
npm run build:transform
for variant in native arm64 x64 swar; do
  set -- --enable simd
  if [ "$variant" != native ]; then set -- "$@" --transform ./transform; fi
  if [ "$variant" = swar ]; then set -- --transform ./transform; fi
  AS_SIMD_TARGET="$variant" node_modules/.bin/asc "$src" --config none --exportRuntime -O3 "$@" -o "build/corpora/utf-$variant.wasm"
done
length_src=${UTF_AS_DIR:-../utf-as}/assembly/utf/length.ts
node_modules/.bin/asc "$length_src" --config none -O3 --enable simd -o build/corpora/length-native.wasm
for mode in 0 1; do
  AS_SIMD_MASK_COUNTS="$mode" AS_SIMD_TARGET=x64 node_modules/.bin/asc "$length_src" --config none -O3 --enable simd --transform ./transform -o "build/corpora/length-x64-$mode.wasm"
done
AS_SIMD_WINDOW_LOOPS=0 AS_SIMD_TARGET=x64 "$PWD/node_modules/.bin/asc" "$length_src" --config none -O3 --enable simd --transform ./transform -o build/corpora/length-window-0.wasm
AS_SIMD_WINDOW_SENTINEL=0 AS_SIMD_TARGET=x64 "$PWD/node_modules/.bin/asc" "$length_src" --config none -O3 --enable simd --transform ./transform -o build/corpora/length-window-1.wasm
