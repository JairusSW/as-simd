#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats/fp32-scale
asc=node_modules/.bin/asc
runner=${1:?Wago stream runner}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
node corpora/float-mix/scale-input.mjs "$out"
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for mode in plain control hand bucket probe sample; do
    case "$mode" in
      plain) source=scale; set -- --enable simd ;;
      hand) source=scale-hand; set -- --disable simd ;;
      *) source=scale; set -- --disable simd --transform ./transform ;;
    esac
    (
      if [ "$mode" = sample ]; then unset AS_SIMD_WORD_FLOAT_SCALE; else export AS_SIMD_WORD_FLOAT_SCALE="$mode"; fi
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
        "$asc" "corpora/float-mix/$source.ts" --config none -O3 --exportRuntime "$@" -o "$dir/$mode.wasm"
    )
    if [ "$mode" != plain ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$mode.wasm"
    fi
  done
  node corpora/float-mix/check-scale.mjs "$dir"
done
export AS_SIMD_BUFFER_PHASE=0
for fixture in audio sparse full; do
  input="$out/$fixture.bin"
  for size in 1024 65536 1048576; do
    for order in forward reverse; do
      for runtime in node bun; do
        if [ "$runtime" = node ]; then dir="$out/v8"; else dir="$out/jsc"; fi
        for mode in plain hand bucket probe sample; do
          if [ "$order" = forward ]; then set -- control "$mode"; else set -- "$mode" control; fi
          "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
            > "$out/$runtime-$fixture-$size-$mode-$order.jsonl"
        done
      done
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out/wago" "$input" "$order" "$revision" float-formats-fp32-scale \
        > "$out/wago-$fixture-$size-$order.jsonl"
    done
  done
done
