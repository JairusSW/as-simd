#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
suite=constant-halfword-dots
if [ "${AS_SIMD_HALFWORD_SUITE:-0}" = bias ]; then suite=biased-halfword-dots; fi
root="build/$suite/$arch"
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir="$root/$engine"
      for profile in plain hand auto; do
        set -- "$dir/control.wasm" "$dir/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
      > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
