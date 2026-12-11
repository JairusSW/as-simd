#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
root=build/strict-byte-dots/$arch
export JSC_useWasmRelaxedSIMD=1
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir=$root/$engine
      for profile in plain hand pack shuffle auto; do
        set -- "$dir/dot-relaxed.wasm" "$dir/dot-$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-strict-byte-dots-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 strict-byte-dots \
      > "$out/$arch-strict-byte-dots-wago-$order-$size.jsonl"
  done
done
