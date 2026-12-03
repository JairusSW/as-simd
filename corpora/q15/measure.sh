#!/bin/sh
set -eu
dir=$1; runner=$2; payload=$3; host=$4; target=$5
bases="plain off"
if [ "$host" = hub ]; then bases="$bases hand-plain"; fi
for engine in node bun; do
  for base in $bases; do
    for order in forward reverse; do
      set -- "$dir/$target-$base.wasm" "$dir/$target-auto.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" "$payload" 65536 134217728 > "$dir/$host-q15-$engine-$base-$order.jsonl"
    done
  done
done
