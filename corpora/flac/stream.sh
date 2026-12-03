#!/bin/sh
set -eu
out=$1; runner=$2; input=$3; host=$4
for size in 512 65536; do
  for engine in node bun; do
    for base in plain hand; do
      for order in forward reverse; do
        set -- "$out/stream-$base.wasm" "$out/stream-auto.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" "$runner" "$@" "$input" "$size" 33554432 > "$out/$host-scalarc16-$engine-$size-$base-$order.jsonl"
      done
    done
  done
done
