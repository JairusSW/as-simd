#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/uniform-output-maps
runner=${1:?Wago stream runner}
export AS_SIMD_BITWISE_SUITE=fixed-point-maps AS_SIMD_BITWISE_MODULES="$root"
unset AS_SIMD_OUTPUT_ALIAS AS_SIMD_FIXED_POINT_SINGLE_PASS
mkdir -p "$root/fixtures" "$root/results"
for size in 65536 1048576; do
  for layout in zero white prefix dense; do
    node corpora/bitmap/fixed-point-input.mjs "$root/fixtures/$layout-$size.bin" "$size" "$layout"
  done
done
for phase in 0 1; do
  export AS_SIMD_BUFFER_PHASE="$phase"
  for size in 65536 1048576; do
    for layout in zero white prefix dense; do
      input="$root/fixtures/$layout-$size.bin"
      output="$root/results/phase-$phase/$layout"
      summary="$output/$size-summary.jsonl"
      if [ "${AS_SIMD_UNIFORM_OUTPUT_RESUME:-0}" = 1 ] && [ -f "$summary" ] &&
        node corpora/bitmap/report-bitwise-groups.mjs arm64 "$input" "$output" "$size" > "$summary"; then
        continue
      fi
      sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$input" "$output" "$runner" "$size"
      node corpora/bitmap/report-bitwise-groups.mjs arm64 "$input" "$output" "$size" > "$summary"
    done
  done
done
