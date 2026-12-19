#!/bin/sh
set -eu

root=${1:-build/map-direct-index}
input=${2:-build/twitter.min.json}
mkdir -p "$root/results"

for runtime in node bun; do
  if [ "$runtime" = node ]; then engine=v8; else engine=jsc; fi
  for placement in separate alias; do
    for order in forward reverse; do
      control="$root/arm64-$engine-control-direct.wasm"
      direct="$root/arm64-$engine-auto-direct.wasm"
      named="$root/arm64-$engine-auto-named.wasm"
      if [ "$order" = reverse ]; then
        first=$direct; second=$control
        source_first=$direct; source_second=$named
      else
        first=$control; second=$direct
        source_first=$named; source_second=$direct
      fi
      if [ "$placement" = alias ]; then
        AS_SIMD_OUTPUT_ALIAS=first-input "$runtime" corpora/applications/run.mjs \
          "$first" "$second" "$input" 1048576 16777216 \
          > "$root/results/$runtime-$placement-$order.jsonl"
        AS_SIMD_OUTPUT_ALIAS=first-input "$runtime" corpora/applications/run.mjs \
          "$source_first" "$source_second" "$input" 1048576 16777216 \
          > "$root/results/$runtime-$placement-source-$order.jsonl"
      else
        "$runtime" corpora/applications/run.mjs \
          "$first" "$second" "$input" 1048576 16777216 \
          > "$root/results/$runtime-$placement-$order.jsonl"
        "$runtime" corpora/applications/run.mjs \
          "$source_first" "$source_second" "$input" 1048576 16777216 \
          > "$root/results/$runtime-$placement-source-$order.jsonl"
      fi
    done
  done
done
