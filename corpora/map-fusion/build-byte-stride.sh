#!/bin/sh
set -eu

root=${1:-build/byte-stride}
mkdir -p "$root"
for target in arm64 x64; do
  for engine in v8 jsc wago; do
    for mode in control auto; do
      if [ "$mode" = control ]; then
        AS_SIMD_WORD_MAP_FUSION=0
        export AS_SIMD_WORD_MAP_FUSION
      else
        unset AS_SIMD_WORD_MAP_FUSION
      fi
      name="$target-$engine-$mode"
      if [ "$engine" = v8 ]; then name="$target-$mode"; fi
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/map-fusion/byte-stride-chains.ts \
          --config none --disable simd -O3 --exportRuntime --transform ./transform \
          -o "$root/$name.wasm"
    done
  done
done
