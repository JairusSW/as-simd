#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
asc=node_modules/.bin/asc
out=build/wide-swar
fixture=corpora/byte-windows/wide.ts
mkdir -p "$out"
"$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 -o "$out/native.wasm"
"$asc" corpora/byte-windows/wide-live.ts --config none --enable simd -O3 -o "$out/live-native.wasm"

for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for profile in fallback:0 packed:0 hand:0 tree:wide-tree seeded:wide-load; do
    stem=${profile%:*}
    source=$fixture
    arithmetic=1
    offsets=1
    if [ "$stem" = fallback ]; then arithmetic=0; offsets=0; fi
    if [ "$stem" = hand ]; then source=corpora/byte-windows/wide-swar-hand.ts; fi
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_WORD_WINDOWS="${profile#*:}" \
      AS_SIMD_WORD_ARITHMETIC="$arithmetic" AS_SIMD_WORD_IMMEDIATE_OFFSETS="$offsets" \
      "$asc" "$source" --config none --disable simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/$stem.wasm" --textFile "$dir/$stem.wat"
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$stem.wasm"
  done
  ln -sf ../native.wasm "$dir/native.wasm"
  for profile in tree seeded; do
    if cmp -s "$dir/$profile.wasm" "$dir/packed.wasm"; then
      echo "Expected $profile to lower wider windows on $target" >&2
      exit 1
    fi
  done
  node corpora/byte-windows/check-native.mjs --wide "$out/native.wasm" \
    "$dir/packed.wasm" "$dir/hand.wasm" "$dir/tree.wasm" "$dir/seeded.wasm"
  AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_WORD_WINDOWS=wide-tree \
    AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_IMMEDIATE_OFFSETS=1 \
    "$asc" corpora/byte-windows/wide-live.ts --config none --disable simd -O3 --transform ./transform -o "$dir/live.wasm"
  node corpora/byte-windows/check-native.mjs --wide "$out/live-native.wasm" "$dir/live.wasm"
done
