#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/corpora/vector-equality
for engine in ${AS_SIMD_RECORD_ENGINES:-v8 jsc wago}; do
  base="$root/native-arm64-$engine"
  mkdir -p "$base"
  for profile in plain direct control hand; do
    source=corpora/vector-equality/index.ts
    equality=0
    unroll=1
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      direct) equality=1; unroll=0 ;;
      control) equality="" ;;
      hand) source=corpora/vector-equality/packed-hand.ts; set -- ;;
    esac
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_RECORD_COUNT=0 \
      AS_SIMD_WHOLE_EQUALITY="$equality" AS_SIMD_UNROLL="$unroll" \
      node_modules/.bin/asc "$source" --config none --enable simd -O3 --use HAND=0 --exportRuntime \
      "$@" -o "$base/$profile.wasm"
  done
  for schedule in ${AS_SIMD_RECORD_SCHEDULES:-pairs4 pairs8 narrow4}; do
    out="$root/native-$schedule-arm64-$engine"
    mkdir -p "$out"
    for profile in plain direct control hand; do cp "$base/$profile.wasm" "$out/$profile.wasm"; done
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_RECORD_COUNT="$schedule" \
      node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=0 \
      --exportRuntime --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
    wasm-tools validate "$out/auto.wasm"
    test "$(rg -c 'loop .*as-simd-native-record-count' "$out/auto.wat")" -ge 2
    if [ "$schedule" = narrow4 ] && [ "${AS_SIMD_RECORD_VERIFY_DEFAULT:-0}" = 1 ]; then
      env -u AS_SIMD_NATIVE_RECORD_COUNT AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/default.wasm"
      cmp "$out/auto.wasm" "$out/default.wasm"
    fi
    node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/auto.wasm"
  done
done
