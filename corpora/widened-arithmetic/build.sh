#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=widened-arithmetic
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control auto hand; do
    enabled=0; hand=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      auto) enabled=1 ;;
      hand) hand=1; set -- ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WIDENED_ARITHMETIC="$enabled" \
      node_modules/.bin/asc "corpora/$suite/index.ts" --config none -O3 --enable simd --exportRuntime \
      --use "HAND=$hand" "$@" -o "$out/$profile.wasm"
  done
  node "corpora/$suite/check.mjs" "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  wasm-tools print "$out/auto.wasm" > "$out/auto.wat"
  for instruction in i32x4.extmul_low_i16x8_s i64x2.extmul_high_i32x4_u \
    i16x8.extadd_pairwise_i8x16_u i32x4.extadd_pairwise_i16x8_s; do
    rg -q -F "$instruction" "$out/auto.wat"
  done
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_WIDENED_ARITHMETIC
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc "corpora/$suite/index.ts" --config none -O3 --enable simd --exportRuntime \
        --use HAND=0 --transform ./transform -o "$out/default.wasm"
    )
    cmp "$out/default.wasm" "$out/auto.wasm"
  fi
done
