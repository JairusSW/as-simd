#!/bin/sh
set -eu
dir=$1; apps=$2; payload=$3; host=$4
for engine in node bun; do
  for base in vectors gp; do
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/mix.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$apps" "$@" "$payload" 65536 33554432 > "$dir/$host-eqmix-$engine-$base-$order.jsonl"
    done
  done
done
