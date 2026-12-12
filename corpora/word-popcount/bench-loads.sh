#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_BITMAP_SUITE:-word-popcount-loads}
case "$suite" in
  word-popcount-loads) profiles="plain prior control hand auto"; candidates="plain prior hand auto" ;;
  bitmap-map-count) profiles="plain control hand fused auto"; candidates="plain hand fused auto" ;;
  *) exit 2 ;;
esac
directory="build/$suite/$arch"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$directory/$engine"
      mkdir -p "$out"
      for profile in $profiles; do
        source=corpora/word-popcount/simd.ts
        shape=0; population=0; reduction=
        set -- --enable simd --transform ./transform
        if [ "$suite" = bitmap-map-count ]; then
          source=corpora/word-popcount/map.ts
          case "$profile" in
            plain) set -- --enable simd ;;
            hand) source=corpora/word-popcount/map-hand.ts; set -- --enable simd ;;
            fused) population=1; reduction=AS_SIMD_MAP_REDUCTION=1 ;;
            auto) population=1 ;;
          esac
        else
          case "$profile" in
            plain) set -- --enable simd ;;
            control) shape=expose ;;
            hand) source=corpora/word-popcount/hand-lanes.ts; set -- --disable simd ;;
            auto) shape=1 ;;
          esac
        fi
        if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
        env ${reduction:+$reduction} AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_LANE_POPCOUNT=1 \
          AS_SIMD_MAP_BIT_COUNTS="$population" \
          AS_SIMD_POPCOUNT_STORES=1 AS_SIMD_POPCOUNT_LOADS="$shape" \
          node_modules/.bin/asc "$source" --config none -O3 "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      if [ "$suite" = bitmap-map-count ]; then
        test "$(rg -c '^ *loop .*as-simd-fused-reduction$' "$out/auto.wat")" -eq 3
        if rg -q 'as-simd-fused-reduction' "$out/control.wat"; then exit 1; fi
        if [ "$arch" = arm64 ]; then
          test "$(rg -c '^ *loop .*as-simd-fused-reduction-batch-counts$' "$out/auto.wat")" -eq 3
          (
            unset AS_SIMD_MAP_BIT_COUNTS AS_SIMD_MAP_REDUCTION
            set -- --config none --enable simd -O3 --transform ./transform
            if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              node_modules/.bin/asc corpora/word-popcount/map.ts "$@" -o "$out/default.wasm"
          )
          cmp "$out/auto.wasm" "$out/default.wasm"
        fi
        node corpora/word-popcount/check-map.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/fused.wasm "$out"/auto.wasm
        continue
      fi
      if ! rg -q 'i64x2.extract_lane' "$out/control.wat" ||
         rg -q 'v128.load|i64x2.extract_lane' "$out/auto.wat"; then
        echo "Expected the bitmap popcount to load directly into GP words on $arch/$engine" >&2
        exit 1
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
      node corpora/word-popcount/check.mjs "$out"/plain.wasm "$out"/prior.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/alu-mix/check-stores.mjs "$out"/plain.wasm "$out"/prior.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
    done
    if [ "$suite" = bitmap-map-count ]; then
      out="$directory/masked"
      mkdir -p "$out"
      node_modules/.bin/asc corpora/word-popcount/map-masked.ts --config none --enable simd -O3 -o "$out/plain.wasm"
      for mode in 1 4; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_MAP_BIT_COUNTS=1 AS_SIMD_MAP_REDUCTION="$mode" \
          node_modules/.bin/asc corpora/word-popcount/map-masked.ts --config none --enable simd -O3 \
            --transform ./transform -o "$out/$mode.wasm" -t "$out/$mode.wat"
        rg -q 'as-simd-fused-reduction' "$out/$mode.wat"
      done
      node corpora/word-popcount/check-map.mjs "$out"/plain.wasm "$out"/1.wasm "$out"/4.wasm
    fi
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
          for profile in $candidates; do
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
