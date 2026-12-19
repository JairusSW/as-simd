#!/bin/sh
set -eu

root=${1:-.}
cd "$root"
mkdir -p feedback-chains/results/corrected

for placement in separate alias; do
  for order in forward reverse; do
    if [ "$order" = forward ]; then
      first=feedback-chains/control.wasm
      second=feedback-chains/auto.wasm
    else
      first=feedback-chains/auto.wasm
      second=feedback-chains/control.wasm
    fi
    if [ "$placement" = alias ]; then
      AS_SIMD_OUTPUT_ALIAS=first-input node corpora/applications/run.mjs \
        "$first" "$second" twitter.min.json 1048576 16777216 \
        > "feedback-chains/results/corrected/$placement-$order.jsonl"
    else
      node corpora/applications/run.mjs \
        "$first" "$second" twitter.min.json 1048576 16777216 \
        > "feedback-chains/results/corrected/$placement-$order.jsonl"
    fi
  done
done
