#!/bin/sh
set -eu
dir=$1; runner=$2; host=$3
export UTF_BENCH_DECODE_ONLY=1
: "${UTF_BENCH_PAYLOADS:?expected json-as payload directory}"
for engine in node bun; do
  for gp in 0 1 2; do
    for order in forward reverse; do
      set -- "$dir/simd-auto.wasm" "$dir/prefix-$gp.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" > "$dir/$host-decodeload-$engine-$gp-$order.jsonl"
    done
  done
done
