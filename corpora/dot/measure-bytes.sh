#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
root=build/byte-dots/$arch
# Bun's JavaScriptCore build keeps this proposal disabled by default.
export JSC_useWasmRelaxedSIMD=1
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir=$root/$engine
      for suite in byte-dots adler-byte-dots; do
        prefix=dot
        variants="plain hand auto"
        spans=1
        if [ "$suite" = adler-byte-dots ]; then prefix=app; variants="plain hand weights both"; spans=2; fi
        for variant in $variants; do
          set -- "$dir/$prefix-control.wasm" "$dir/$prefix-$variant.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 "$spans" \
            > "$out/$arch-$suite-$variant-$runtime-$order-$size.jsonl"
        done
      done
    done
    for suite in byte-dots adler-byte-dots; do
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
        > "$out/$arch-$suite-wago-$order-$size.jsonl"
    done
  done
done
