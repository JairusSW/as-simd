#!/bin/sh
set -eu
arch=$1
payload=$2
out=$3
native_engines=${AS_SIMD_COHORT_NATIVE_ENGINES-"v8 jsc wago"}
swar_engines=${AS_SIMD_COHORT_SWAR_ENGINES-"v8 jsc wago"}
export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
for phase in 0 1; do
  export AS_SIMD_BUFFER_PHASE="$phase"
  for engine in $native_engines; do
    node corpora/cohort/report.mjs "$arch" "$payload" "$out/phase-$phase" "$engine" \
      > "$out/phase-$phase/$engine-summary.jsonl"
  done
done

export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=1048576
export AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIRECT_SWAR=1
for engine in $swar_engines; do
  node corpora/cohort/report.mjs "$arch" "$payload" "$out/swar" "$engine" > "$out/swar/$engine-summary.jsonl"
done
