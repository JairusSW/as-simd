#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
suite=${AS_SIMD_BYTE_COUNTS_SUITE:-swar-byte-counts}
case "$suite" in swar-byte-counts|swar-byte-counts-packed|swar-byte-counts-factored);; *) exit 2;; esac
dir="build/$suite/$arch"
mkdir -p "$out"
variants="plain hand control prior value"
if [ "$suite" = swar-byte-counts-factored ]; then variants=value; fi
if [ "$suite" = swar-byte-counts-factored ]; then
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/host.json"
fi
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      for variant in $variants; do
        first="$dir/$variant.wasm"
        second="$dir/auto.wasm"
        if [ "$order" = reverse ]; then first="$dir/auto.wasm"; second="$dir/$variant.wasm"; fi
        "$runtime" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 4194304 \
          > "$out/$arch-$suite-$runtime-$variant-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 swar-byte-counts \
      > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
