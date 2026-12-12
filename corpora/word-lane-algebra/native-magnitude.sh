#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
dir="build/native-magnitude/$arch"
fixture=corpora/word-lane-algebra/native-magnitude
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$dir/$engine"
      mkdir -p "$out"
      for profile in plain control hand auto; do
        source="$fixture.ts"
        rule=0
        set --
        case "$profile" in
          control) set -- --transform ./transform ;;
          hand) source="$fixture-hand.ts" ;;
          auto) set -- --transform ./transform; rule=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_LANE_MAGNITUDE="$rule"           node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime "$@"           -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      for op in i16x8.abs i32x4.abs i64x2.abs; do
        rg -Fq "$op" "$out/auto.wat"
        if rg -Fq "$op" "$out/control.wat"; then exit 1; fi
      done
      (
        unset AS_SIMD_LANE_MAGNITUDE
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$fixture.ts" --config none -O3 --enable simd --exportRuntime \
            --transform ./transform -o "$out/default.wasm"
      )
      cmp "$out/auto.wasm" "$out/default.wasm"
      node corpora/check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/stream-order/traps.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
    done
    ;;
  measure)
    input=$3
    wago=$4
    results="build/native-magnitude/results/$arch"
    mkdir -p "$results"
    for size in ${AS_SIMD_MAGNITUDE_BYTES:-65536 1048576}; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          for profile in plain hand auto; do
            set -- "$dir/$engine/control.wasm" "$dir/$engine/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608               > "$results/$arch-native-magnitude-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order"           227dfd64ddb3760ae8547eb69a27da38c6cd8676 native-magnitude           > "$results/$arch-native-magnitude-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
