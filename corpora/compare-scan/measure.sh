#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_COMPARE_DIR:-build/compare-scan}
input=${1:?payload file}
results=${2:?receipt directory}
wago_runner=${3:?Wago runner}
revision=${4:?Wago revision}
mkdir -p "$results"
snapshot() {
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'
}
snapshot > "$results/host-start.json"
for order in forward reverse; do
  node corpora/compare-scan/measure.mjs "$root" "$input" "$order" > "$results/v8-$order.jsonl"
  bun corpora/compare-scan/measure.mjs "$root" "$input" "$order" > "$results/jsc-$order.jsonl"
  "$wago_runner" "$root" "$input" "$order" "$revision" > "$results/wago-$order.jsonl"
done
node corpora/compare-scan/report.mjs "$root" "$results" "$input" "$revision" > "$results/summary.jsonl"
snapshot > "$results/host-end.json"
