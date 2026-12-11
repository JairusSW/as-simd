#!/bin/sh
set -eu
arch=$1
dir=$2
input=$3
out=$4
wago=$5
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for engine in wago v8 jsc; do
  for profile in plain cursor index end aligned; do
    cp "$dir/$profile.wasm" "$dir/$arch/$engine/$profile.wasm"
  done
done
for size in 65536 1048576; do
  for order in forward reverse; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/$arch/wago" "$input" "$order" \
      "$revision" buffer-addressing > "$out/$arch-buffer-addressing-wago-$order-$size.jsonl"
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      for profile in plain cursor index end aligned; do
        control="$dir/$arch/$engine/control.wasm"
        candidate="$dir/$profile.wasm"
        if [ "$order" = forward ]; then set -- "$control" "$candidate"
        else set -- "$candidate" "$control"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" \
          > "$out/$arch-buffer-addressing-$profile-$runtime-$order-$size.jsonl"
      done
    done
  done
done
