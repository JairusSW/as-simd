#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
mode=${2:-unsigned}
case "$mode" in
  unsigned) suite=float-formats-quantize; source=quantize; fixtures="normalized depth"; oracle= ;;
  signed) suite=float-formats-quantize-signed; source=quantize-signed; fixtures="normalized audio"; oracle=--signed ;;
  *) exit 2 ;;
esac
out=build/pixels/$source
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:-build}" in
  build)
    npm run build:transform
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        narrow=1
        set --
        case "$profile" in
          hand) set -- --use AS_SIMD_QUANTIZE_HAND=1 ;;
          control) narrow=0; set -- --transform ./transform ;;
          auto) set -- --transform ./transform ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_NARROW="$narrow" \
          node_modules/.bin/asc "corpora/pixels/$source.ts" --config none --enable simd --exportRuntime -O3 "$@" \
            -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
      done
      rg -q 'f32x4\.min' "$dir/plain.wat"
      if rg -q 'f32x4\.(min|max)' "$dir/auto.wat"; then
        echo "Unexpected floating-point clamp in $dir/auto.wat" >&2
        exit 1
      fi
      node corpora/pixels/check-quantize.mjs "$out" $oracle "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    bun corpora/pixels/check-quantize.mjs "$out" $oracle "$out/jsc/plain.wasm" "$out/jsc/control.wasm" "$out/jsc/hand.wasm" "$out/jsc/auto.wasm"
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=16384 "$out/wago-build/wago" "$out/wago" "$out/special.bin" check "$revision" "$suite"
    ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    for fixture in $fixtures; do
      for size in 65536 1048576; do
        for order in forward reverse; do
          for runtime in node bun; do
            if [ "$runtime" = node ]; then dir="$out/v8"; else dir="$out/jsc"; fi
            for reference in plain control hand; do
              if [ "$order" = forward ]; then set -- "$reference" auto; else set -- auto "$reference"; fi
              "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$out/$fixture.bin" "$size" 4194304 \
                > "$out/$runtime-$fixture-$size-$reference-$order.jsonl"
            done
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$out/$fixture.bin" "$order" \
            "$revision" "$suite" > "$out/wago-$fixture-$size-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
