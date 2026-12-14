#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
runner=${1:?Wago stream runner}
out=build/float-formats/bf16-encode
rev=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for profile in scalar swar carry simd mixed shuffle; do
  feature=--enable
  mode=0
  case "$profile" in
    scalar) feature=--disable ;;
    swar) feature=--disable; mode=1 ;;
    carry) feature=--disable; mode=4 ;;
    mixed) mode=2 ;;
    shuffle) mode=3 ;;
  esac
  node_modules/.bin/asc corpora/float-formats/bench-bf16-encode.ts --config none \
    "$feature" simd --use "AS_SIMD_BF16_ENCODE=$mode" -O3 --exportRuntime -o "$out/$profile.wasm"
  if [ "$feature" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
  fi
done
node corpora/float-formats/input.mjs "$out/input.bin" bf16-encode

export AS_SIMD_BUFFER_PHASE=0
for size in 65536 1048576; do
  for order in forward reverse; do
    for runtime in node bun; do
      for pair in scalar:swar swar:carry simd:mixed simd:shuffle; do
        first=${pair%:*}
        second=${pair#*:}
        if [ "$order" = reverse ]; then set -- "$second" "$first"; else set -- "$first" "$second"; fi
        "$runtime" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$out/input.bin" "$size" 4194304 \
          > "$out/$runtime-$order-$size-$first-$second.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out" "$out/input.bin" "$order" "$rev" float-formats-bf16-encode \
      > "$out/wago-$order-$size.jsonl"
  done
done
