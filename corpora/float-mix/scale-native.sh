#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats/fp32-scale-native
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:-build}" in
  build)
    mkdir -p "$out"
    node corpora/float-mix/scale-input.mjs "$out"
    for profile in simd mixed; do
      mixed=0
      if [ "$profile" = mixed ]; then mixed=1; fi
      node_modules/.bin/asc corpora/float-mix/scale-native.ts --config none -O3 --exportRuntime \
        --enable simd --use AS_SIMD_SCALE_MIXED="$mixed" -o "$out/$profile.wasm"
      wasm-tools validate --features all,-relaxed-simd "$out/$profile.wasm"
    done
    node corpora/float-mix/check-scale-native.mjs "$out"
    bun corpora/float-mix/check-scale-native.mjs "$out"
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    for fixture in audio sparse full; do
      for size in 65536 1048576; do
        for order in forward reverse; do
          if [ "$order" = forward ]; then set -- simd mixed; else set -- mixed simd; fi
          for runtime in node bun; do
            "$runtime" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$out/$fixture.bin" "$size" 4194304 \
              > "$out/$runtime-$fixture-$size-$order.jsonl"
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out" "$out/$fixture.bin" "$order" \
            "$revision" float-formats-native-fp32-scale > "$out/wago-$fixture-$size-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
