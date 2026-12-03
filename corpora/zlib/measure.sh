#!/bin/sh
set -eu
dir=$1; runner=$2; input=$3; host=$4
for engine in node bun; do
 for base in plain off hand; do
  for order in forward reverse; do
   set -- "$dir/app-$base.wasm" "$dir/app-auto.wasm"
   if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
   "$engine" "$runner" "$@" "$input" 65536 33554432 2 > "$dir/$host-zlib-$engine-$base-$order.jsonl"
  done
 done
done
