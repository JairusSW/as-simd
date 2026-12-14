#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/corpora/vector-equality
for engine in ${AS_SIMD_RECORD_ENGINES:-v8 jsc wago}; do
  base="$root/masked-arm64-$engine"
  mkdir -p "$base"
  for profile in plain direct control hand; do
    source=corpora/vector-equality/index.ts
    simd=--disable
    masked=0
    set -- --transform ./transform
    case "$profile" in
      plain) simd=--enable; set -- ;;
      direct) masked=scratch ;;
      hand) source=corpora/vector-equality/masked-word-hand.ts; set -- ;;
    esac
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_MASKED_RECORDS=$masked \
      node_modules/.bin/asc "$source" --config none "$simd" simd -O3 --use HAND=0 --exportRuntime \
      "$@" -o "$base/$profile.wasm" -t "$base/$profile.wat"
  done
  for schedule in ${AS_SIMD_MASKED_SCHEDULES:-unfactored factor}; do
    out="$root/masked-$schedule-arm64-$engine"
    mkdir -p "$out"
    for profile in plain direct control hand; do cp "$base/$profile.wasm" "$out/$profile.wasm"; done
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_MASKED_RECORDS="$schedule" \
      node_modules/.bin/asc corpora/vector-equality/index.ts --config none --disable simd -O3 --use HAND=0 \
      --exportRuntime --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
    test "$(rg -c 'loop .*as-simd-record-batch' "$out/auto.wat")" = 2
    if [ "$schedule" = factor ] && [ "${AS_SIMD_MASKED_VERIFY_DEFAULT:-0}" = 1 ]; then
      env -u AS_SIMD_WORD_MASKED_RECORDS AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/vector-equality/index.ts --config none --disable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/default.wasm"
      cmp "$out/auto.wasm" "$out/default.wasm"
    fi
    node corpora/check.mjs "$out/plain.wasm" "$out/direct.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/auto.wasm"
  done
done
