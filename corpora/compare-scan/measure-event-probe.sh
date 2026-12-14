#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

out=${1:?case build directory}
scan_runner=${2:?Wago scan runner}
json_runner=${3:?Wago JSON validator runner}
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export AS_SIMD_COMPARE_DIR=$out
export AS_SIMD_COMPARE_PROFILES='plain control hand group group-wago auto auto-wago'
export AS_SIMD_JSON_PHASE=validate-direct AS_SIMD_JSON_WARMUP=12 AS_SIMD_JSON_CALLS=128

sh corpora/compare-scan/measure.sh "$out/clean.utf16le" "$out/results" "$scan_runner" "$rev"
for fixture in long twitter; do
  for order in forward reverse; do
    "$json_runner" "$out/json" "$out/payloads" "$order" "$rev" "$fixture" 0 1 probe \
      > "$out/results/json-$fixture-wago-$order.jsonl"
  done
  for engine in v8 jsc; do
    runtime=node
    if [ "$engine" = jsc ]; then runtime=bun; fi
    for candidate in 1 probe; do
      "$runtime" corpora/json-as/run.mjs "$out/json/$engine-0.wasm" "$out/json/$engine-$candidate.wasm" \
        "$out/payloads/$fixture.min.json" > "$out/results/json-$fixture-$engine-$candidate.jsonl"
    done
  done
done
