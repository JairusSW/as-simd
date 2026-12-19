#!/bin/sh
set -eu

root=${1:-build/byte-stride}
input=${2:-build/twitter.min.json}
target=${3:-arm64}
runtimes=${4:-"node bun"}
mkdir -p "$root/results"

for runtime in $runtimes; do
  module=$target
  if [ "$runtime" = bun ]; then module="$target-jsc"; fi
  for placement in separate alias; do
    for order in forward reverse; do
      if [ "$order" = forward ]; then
        first="$root/$module-control.wasm"
        second="$root/$module-auto.wasm"
      else
        first="$root/$module-auto.wasm"
        second="$root/$module-control.wasm"
      fi
      prefix=$runtime
      if [ "$target" = x64 ]; then prefix="x64-$runtime"; fi
      "$runtime" corpora/map-fusion/measure-byte-stride.mjs \
        "$first" "$second" "$input" 1048576 "$placement" \
        > "$root/results/$prefix-$placement-$order.jsonl"
    done
  done
done
