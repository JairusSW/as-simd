#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_MAGNITUDE_SUITE:-native-magnitude}
case "$suite" in native-magnitude|native-magnitude-compose) ;; *) exit 2 ;; esac
dir="build/$suite/$arch"
fixture=corpora/word-lane-algebra/native-magnitude
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$dir/$engine"
      mkdir -p "$out"
      for profile in plain control hand auto; do
        source="$fixture.ts"
        rule=0
        cleanup=0
        set --
        case "$profile" in
          control) set -- --transform ./transform ;;
          hand) source="$fixture-hand.ts" ;;
          auto) set -- --transform ./transform; rule=1 ;;
        esac
        if [ "$suite" = native-magnitude-compose ]; then
          case "$profile" in
            control) rule=1 ;;
            auto) cleanup=1 ;;
          esac
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_LANE_MAGNITUDE="$rule" AS_SIMD_MAGNITUDE_CLEANUP="$cleanup" \
          node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime "$@" \
            -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      for op in i16x8.abs i32x4.abs i64x2.abs; do
        rg -Fq "$op" "$out/auto.wat"
        if [ "$suite" = native-magnitude ] && rg -Fq "$op" "$out/control.wat"; then exit 1; fi
      done
      (
        unset AS_SIMD_LANE_MAGNITUDE AS_SIMD_MAGNITUDE_CLEANUP
        if [ "$suite" = native-magnitude ]; then export AS_SIMD_MAGNITUDE_CLEANUP=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$fixture.ts" --config none -O3 --enable simd --exportRuntime \
            --transform ./transform -o "$out/default.wasm"
      )
      selected=auto
      if [ "$suite" = native-magnitude-compose ] && { [ "$arch" != arm64 ] || [ "$engine" = jsc ]; }; then
        selected=control
      fi
      cmp "$out/$selected.wasm" "$out/default.wasm"
      node corpora/check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/stream-order/traps.mjs --large-groups "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
    done
    ;;
  measure)
    input=$3
    wago=$4
    results=${AS_SIMD_MAGNITUDE_RESULTS:-build/$suite/results/$arch}
    mkdir -p "$results"
    for size in ${AS_SIMD_MAGNITUDE_BYTES:-65536 1048576}; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          for profile in plain hand auto; do
            set -- "$dir/$engine/control.wasm" "$dir/$engine/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
          > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
