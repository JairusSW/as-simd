#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check, measure, or report}
input=${2:-build/twitter.min.json}
arch=${AS_SIMD_TARGET:-arm64}
suite=${AS_SIMD_GENERIC_SUITE:-generic-unsigned}
case "$suite" in generic-unsigned|generic-ordered|generic-bitmasks) ;; *) exit 2 ;; esac
root="build/$suite"
runner="$root/wago-build/wago"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
export AS_SIMD_BUFFER_PHASE=0
profiles="plain hand control auto"
if [ "$suite" = generic-ordered ]; then profiles="$profiles native"; fi

case "$action" in
  build)
    asc=node_modules/.bin/asc
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        set --
        feature=--enable
        hand=0
        unsigned=1
        ordered=1
        extrema=1
        bitmasks=0
        case "$profile" in
          hand) hand=1 ;;
          native) set -- --transform ./transform ;;
          control|auto)
            set -- --transform ./transform
            if [ "$suite" = generic-bitmasks ]; then
              if [ "$profile" = auto ]; then bitmasks=1; fi
            else
              feature=--disable
              if [ "$profile" = control ]; then
                if [ "$suite" = generic-unsigned ]; then unsigned=0; else ordered=0; extrema=0; fi
              fi
            fi
            ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_UNSIGNED_GENERICS="$unsigned" \
          AS_SIMD_WORD_ORDERED_GENERICS="$ordered" AS_SIMD_EXTREMA_THRESHOLD="$extrema" AS_SIMD_BITMASK_ALGEBRA="$bitmasks" \
          "$asc" "corpora/word-lane-algebra/$suite.ts" --config none "$feature" simd -O3 --exportRuntime \
          --use HAND="$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      if [ "$suite/$arch" = generic-bitmasks/arm64 ]; then
        env -u AS_SIMD_BITMASK_ALGEBRA -u AS_SIMD_SELECT_LANE_MASKS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" "corpora/word-lane-algebra/$suite.ts" --config none --enable simd -O3 --exportRuntime \
          --use HAND=0 --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/auto.wasm" "$dir/default.wasm"
      fi
    done
    ;;
  check)
    node transform/__tests__/portable-lanes.test.mjs
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      for profile in control auto; do
        if [ "$suite" = generic-bitmasks ]; then
          wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
        else
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if rg -q 'call .*(__new|V128Fallback)' "$dir/auto.wat"; then
        echo "Expected allocation-free generic maps in $dir/auto.wat" >&2
        exit 1
      fi
      node corpora/check.mjs "$dir/"*.wasm
      # The allocating control has its output compared above. These probes
      # also compare bytes outside the view, including the end of linear memory.
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      if [ "$suite" = generic-ordered ]; then
        node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/native.wasm"
      fi
      if [ "$engine" = jsc ]; then bun corpora/check.mjs "$dir/"*.wasm; fi
    done
    for size in 65536 1048576; do
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" check "$revision" "$suite"
    done
    ;;
  measure)
    results="$root/results/$arch"
    mkdir -p "$results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          dir="$root/$arch/$engine"
          for base in plain control hand; do
            name="auto-$base"
            if [ "$base" = control ]; then name=auto; fi
            if [ "$order" = forward ]; then set -- "$base" auto; else set -- auto "$base"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$arch-$suite-$name-$runtime-$order-$size.jsonl"
          done
          if [ "$suite" = generic-ordered ]; then
            if [ "$order" = forward ]; then set -- plain native; else set -- native plain; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$arch-$suite-native-$runtime-$order-$size.jsonl"
          fi
        done
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$results/$arch-$suite-wago-$order-$size-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" "$order" "$revision" "$suite" \
          > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  report) node corpora/stream-cursors/report-tiles.mjs "$input" "$root/results/$arch" ;;
  *) exit 2 ;;
esac
