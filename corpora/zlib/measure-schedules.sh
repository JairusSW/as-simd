#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
dir="build/adler-groups/$arch"
mkdir -p "$out"
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      for profile in plain fused hand-mixed vec2 vec4 mix2 mix4 gp2; do
        set -- "$dir/app-control.wasm" "$dir/app-$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 2 \
          > "$out/$arch-adler-groups-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 adler-groups \
      > "$out/$arch-adler-groups-wago-$order-$size.jsonl"
  done
done
