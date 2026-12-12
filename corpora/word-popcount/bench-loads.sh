#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=word-popcount-loads
directory="build/$suite/$arch"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$directory/$engine"
      mkdir -p "$out"
      for profile in plain prior control hand auto; do
        source=corpora/word-popcount/simd.ts
        shape=0; set -- --enable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          control) shape=expose ;;
          hand) source=corpora/word-popcount/hand-lanes.ts; set -- --disable simd ;;
          auto) shape=1 ;;
        esac
        if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_LANE_POPCOUNT=1 \
          AS_SIMD_POPCOUNT_STORES=1 AS_SIMD_POPCOUNT_LOADS="$shape" \
          node_modules/.bin/asc "$source" --config none -O3 "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      if ! rg -q 'i64x2.extract_lane' "$out/control.wat" ||
         rg -q 'v128.load|i64x2.extract_lane' "$out/auto.wat"; then
        echo "Expected the bitmap popcount to load directly into GP words on $arch/$engine" >&2
        exit 1
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
      node corpora/word-popcount/check.mjs "$out"/plain.wasm "$out"/prior.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/alu-mix/check-stores.mjs "$out"/plain.wasm "$out"/prior.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
    done
    ;;
  measure)
    input=$3
    wago=$4
    results="build/$suite/results/$arch"
    mkdir -p "$results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          out="$directory/$engine"
          for profile in plain prior hand auto; do
            set -- "$out/control.wasm" "$out/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$directory/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
