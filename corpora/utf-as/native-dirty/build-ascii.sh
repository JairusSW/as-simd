#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=${1:?pass x64 or arm64}
payloads=${2:-../json-as/assembly/__benches__/payloads}
out=build/utf-native-ascii
src=$out/source
mkdir -p "$src"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
cp corpora/utf-as/validator/public-entry.ts "$src/entry.ts"
asc=node_modules/.bin/asc
"$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"

for engine in v8 jsc wago; do
  set -- "$arch-plain"
  for profile in current:default offset4:offset4 adjacent2:adjacent2 adjacent4:adjacent4 adaptive4:adjacent4; do
    mode=${profile%:*}
    schedule=${profile#*:}
    stem=$arch-$engine-$mode
    if [ "$mode" = current ]; then
      (
        unset AS_SIMD_ASCII_RUNS AS_SIMD_ASCII_RETRY AS_SIMD_UTF8_DIRTY_BLOCKS
        if [ "$arch-$engine" = arm64-wago ]; then export AS_SIMD_ASCII_RUNS=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$stem.wasm"
      )
    else
      retry=512
      if [ "$mode" = adaptive4 ]; then retry=adaptive; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS="$schedule" \
        AS_SIMD_ASCII_RETRY="$retry" AS_SIMD_UTF8_DIRTY_BLOCKS=0 \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$stem.wasm"
    fi
    set -- "$@" "$stem"
  done
  if cmp -s "$out/$arch-$engine-offset4.wasm" "$out/$arch-$engine-adjacent4.wasm"; then
    echo "Expected distinct ASCII entry schedules for $arch-$engine" >&2
    exit 1
  fi
  if [ "$arch-$engine" = arm64-wago ]; then
    (
      unset AS_SIMD_ASCII_RUNS AS_SIMD_ASCII_RETRY AS_SIMD_UTF8_DIRTY_BLOCKS
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform \
          -o "$out/$arch-$engine-default.wasm"
    )
    cmp "$out/$arch-$engine-offset4.wasm" "$out/$arch-$engine-default.wasm"
    set -- "$@" "$arch-$engine-default"
  fi
  AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check "$@"
done
