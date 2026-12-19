#!/bin/sh
set -eu

root=${1:-.}
cd "$root"
mkdir -p map-direct-index/results/selective

for placement in separate alias; do
  for order in forward reverse; do
    if [ "$order" = forward ]; then
      first=map-direct-index/x64-v8-control-direct.wasm
      second=map-direct-index/x64-v8-auto-direct.wasm
    else
      first=map-direct-index/x64-v8-auto-direct.wasm
      second=map-direct-index/x64-v8-control-direct.wasm
    fi
    if [ "$placement" = alias ]; then
      AS_SIMD_OUTPUT_ALIAS=first-input node corpora/applications/run.mjs \
        "$first" "$second" twitter.min.json 1048576 16777216 \
        > "map-direct-index/results/selective/$placement-$order.jsonl"
    else
      node corpora/applications/run.mjs \
        "$first" "$second" twitter.min.json 1048576 16777216 \
        > "map-direct-index/results/selective/$placement-$order.jsonl"
    fi
  done
done
