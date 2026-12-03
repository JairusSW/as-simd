#!/bin/sh
set -eu
dir=$1; runner=$2; host=$3
for repeats in 1 8 64; do
  calls=$((32768 / repeats))
  for engine in node bun; do
    for base in native installed-swar; do
      for order in forward reverse; do
        set -- "$dir/$base.wasm" "$dir/installed-1.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        UTF_BENCH_REPEATS=$repeats UTF_BENCH_CALLS=$calls "$engine" "$runner" "$@" > "$dir/$host-sizeutf-$engine-$repeats-$base-$order.jsonl"
      done
    done
  done
done
