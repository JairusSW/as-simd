#!/bin/sh
set -eu
dir=$1; apps=$2; payload=$3; host=$4
for engine in node bun; do
  for pair in off:late off:combined on:combined hand:combined; do
    base=${pair%:*}; candidate=${pair#*:}
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$apps" "$@" "$payload" 65536 33554432 > "$dir/$host-inlines-$engine-$base-$candidate-$order.jsonl"
    done
  done
done
