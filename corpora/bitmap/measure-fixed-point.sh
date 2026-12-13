#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/fixed-point-maps
runner=${1:?Wago stream runner}
export AS_SIMD_BITWISE_SUITE=fixed-point-maps AS_SIMD_BUFFER_PHASE=0
mkdir -p "$root/results"
node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$root/results/host.json"

for profile in pcm white binary dense disjoint; do
  export AS_SIMD_OUTPUT_ALIAS=first-input
  unset AS_SIMD_FIXED_POINT_SINGLE_PASS
  dataset=$profile
  sizes="65536 262144 1048576"
  case "$profile" in
    dense) export AS_SIMD_FIXED_POINT_SINGLE_PASS=1; sizes=1048576 ;;
    disjoint) unset AS_SIMD_OUTPUT_ALIAS; dataset=dense ;;
  esac
  for size in $sizes; do
    input="$root/fixtures/$dataset-$size.bin"
    output="$root/results/$profile"
    sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$input" "$output" "$runner" "$size"
    node corpora/bitmap/report-bitwise-groups.mjs arm64 "$input" "$output" "$size" > "$output/$size-summary.jsonl"
  done
done
