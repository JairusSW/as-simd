#!/bin/sh
set -eu
dir=$1; runner=$2; payload=$3; host=$4
for engine in node bun; do
  for base in plain hand direct off; do
    for order in forward reverse; do
      set -- "$dir/scene-$base.wasm" "$dir/scene-auto.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" "$payload" > "$dir/$host-raster-$engine-$base-$order.jsonl"
    done
  done
done
