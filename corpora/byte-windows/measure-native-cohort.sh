#!/bin/sh
set -eu
dir=$1
input=$2
host=$3
out=$4
wago=${5:-}
mkdir -p "$out"
for order in forward reverse; do
  for size in 65536 1048576; do
    if [ "$host" = hub ]; then arch=x64; engines=node; else arch=arm64; engines="node bun"; fi
    for engine in $engines; do
      if [ "$engine" = node ]; then hint=v8; else hint=jsc; fi
      prefix="$arch-$hint"
      for base in plain hand control; do
        name=$base
        if [ "$base" = control ]; then name="$prefix-control"; fi
        set -- "$dir/$name.wasm" "$dir/$prefix-auto.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$host-window-cohort-$base-$engine-$order-$size.jsonl"
      done
    done
    if [ -n "$wago" ]; then
      modules="$dir/wago"
      if [ "$host" = arm64 ]; then modules="$dir/wago-arm64"; fi
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$modules" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 native-windows \
        > "$out/$host-window-cohort-wago-$order-$size.jsonl"
    fi
  done
done
