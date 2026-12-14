#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats/sign
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:-build}" in
  build)
    mkdir -p "$out"
    npm run build:transform
    node corpora/float-mix/scale-input.mjs "$out"
    asc=node_modules/.bin/asc
    source=corpora/float-mix/sign.ts
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$dir/simd.wasm"
      for profile in control fused; do
        sign=0
        if [ "$profile" = fused ]; then sign=1; fi
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_FLOAT_SIGN="$sign" \
          "$asc" "$source" --config none --disable simd --transform ./transform --exportRuntime -O3 \
            -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      done
      node corpora/float-mix/check-sign.mjs "$dir/simd.wasm" "$dir/control.wasm" "$dir/fused.wasm"
      node corpora/stream-order/traps.mjs "$dir/simd.wasm" "$dir/control.wasm" "$dir/fused.wasm"
    done
    bun corpora/float-mix/check-sign.mjs "$out/jsc/simd.wasm" "$out/jsc/control.wasm" "$out/jsc/fused.wasm"
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    for fixture in audio full; do
      for size in 65536 1048576; do
        for order in forward reverse; do
          for runtime in node bun; do
            if [ "$runtime" = node ]; then dir="$out/v8"; else dir="$out/jsc"; fi
            for baseline in simd control; do
              if [ "$order" = forward ]; then set -- "$baseline" fused; else set -- fused "$baseline"; fi
              "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/$fixture.bin" "$size" 4194304 \
                > "$out/$runtime-$fixture-$size-$baseline-$order.jsonl"
            done
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$out/$fixture.bin" "$order" \
            "$revision" float-formats-sign > "$out/wago-$fixture-$size-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
