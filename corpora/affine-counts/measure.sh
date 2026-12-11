#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
dir=build/affine-counts/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" \
      "$revision" affine-counts > "$out/$arch-affine-counts-wago-$order-$size.jsonl"
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      for profile in plain hand auto2 auto4 auto8 wide4; do
        control="$dir/$engine/control.wasm"
        candidate="$dir/$engine/$profile.wasm"
        if [ "$order" = forward ]; then set -- "$control" "$candidate"
        else set -- "$candidate" "$control"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" \
          > "$out/$arch-affine-counts-$profile-$runtime-$order-$size.jsonl"
      done
    done
  done
done
