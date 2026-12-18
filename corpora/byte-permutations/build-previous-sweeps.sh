#!/bin/sh
set -eu
arch=${1:?arm64 or x64}
previous=build/previous
mkdir -p "$previous"
git archive f2f79e19 transform assembly | tar -xf - -C "$previous"
for mode in pixel word-swaps; do
  for engine in v8 jsc wago; do
    root="build/$mode-permutations/$arch/$engine"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc "build/$mode-permutations/$arch/index.ts" \
        --config none --disable simd -O3 --exportRuntime \
        --transform "./$previous/transform" -o "$root/previous.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$root/previous.wasm"
    node corpora/check.mjs "$root/plain.wasm" "$root/previous.wasm" "$root/auto.wasm"
    if [ "$engine" = wago ]; then
      cmp "$root/previous.wasm" "$root/auto.wasm"
    fi
  done
done
