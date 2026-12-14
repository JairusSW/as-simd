#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/saturated-threshold
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?build or measure}" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain hand native swar-control swar-hand swar; do
        hand=0
        rule=1
        set -- --enable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          hand) hand=1 ;;
          swar*) set -- --disable simd --transform ./transform ;;
        esac
        case "$profile" in
          swar-control) rule=0 ;;
          swar-hand) hand=1 ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_SATURATED_THRESHOLD="$rule" \
          node_modules/.bin/asc corpora/lane-clamp/saturated-threshold.ts --config none -O3 --exportRuntime \
            --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in
          swar*) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
          *) wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm" ;;
        esac
      done
      if rg -q 'x(8|16)\.(add|sub)_sat' "$dir/native.wat"; then
        echo "Unexpected saturating arithmetic in $dir/native.wat" >&2
        exit 1
      fi
      cmp "$dir/native.wasm" "$dir/hand.wasm"
      cmp "$dir/swar.wasm" "$dir/swar-hand.wasm"
      if [ "$engine" = jsc ]; then runtime=bun; else runtime=node; fi
      "$runtime" corpora/lane-clamp/check-saturated-threshold.mjs "$out/input.bin" "$dir"/*.wasm
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=131072 "$out/wago-build/wago" "$out/wago" "$out/input.bin" check "$revision" saturated-threshold
    ;;
  measure)
    mkdir -p "$out/results"
    export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=8388608
    for size in 65536 1048576; do
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$out/input.bin" "$order" \
          "$revision" saturated-threshold > "$out/results/wago-$order-$size.jsonl"
        for engine in v8 jsc; do
          dir="$out/$engine"
          if [ "$engine" = v8 ]; then runtime=node; else runtime=bun; fi
          for pair in plain-native swar-control:swar plain-swar; do
            case "$pair" in
              plain-native) set -- plain native ;;
              swar-control:swar) set -- swar-control swar ;;
              plain-swar) set -- plain swar ;;
            esac
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/input.bin" "$size" 8388608 \
              > "$out/results/$engine-${pair%:*}-$order-$size.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
