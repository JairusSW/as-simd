#!/bin/sh
set -eu
dir=$1
input=$2
host=$3
out=$4
wago=${5:-}
mkdir -p "$out"
for order in forward reverse; do
  for size in 64 256 1024 4096 65536 1048576; do
    round=1048576
    if [ "$size" -ge 65536 ]; then round=67108864; fi
    if [ "$host" = hub ]; then arch=x64; engines=node; else arch=arm64; engines="node bun"; fi
    for engine in $engines; do
      if [ "$engine" = node ]; then hint=v8; else hint=jsc; fi
      prefix="$arch-$hint"
      for mode in min8 min64 min256; do
        set -- "$dir/$prefix-control.wasm" "$dir/$prefix-$mode.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/applications/run.mjs "$@" "$input" "$size" "$round" \
          > "$out/$host-window-size-$mode-$engine-$order-$size.jsonl"
      done
    done
    if [ -n "$wago" ]; then
      AS_SIMD_WINDOW_BYTES="$size" "$wago" "$dir" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 native "$arch-wago-control" \
        "$arch-wago-min8" "$arch-wago-min64" "$arch-wago-min256" \
        > "$out/$host-window-size-wago-$order-$size.jsonl"
    fi
  done
done
