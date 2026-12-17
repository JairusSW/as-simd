#!/bin/sh
set -eu
arch=$1
payload=$2
out=$3
wago=$4
native_engines=${AS_SIMD_COHORT_NATIVE_ENGINES-"v8 jsc wago"}
swar_engines=${AS_SIMD_COHORT_SWAR_ENGINES-"v8 jsc wago"}
mkdir -p "$out"

snapshot() {
  "$1" --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'
}
snapshot node > "$out/host-start.json"
snapshot bun > "$out/jsc-start.json"

export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
for phase in 0 1; do
  export AS_SIMD_BUFFER_PHASE="$phase"
  for engine in $native_engines; do
    sh corpora/cohort/measure.sh "$arch" "$payload" "$out/phase-$phase" "$engine" "$wago"
  done
done

export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=1048576
export AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIRECT_SWAR=1
for engine in $swar_engines; do
  sh corpora/cohort/measure.sh "$arch" "$payload" "$out/swar" "$engine" "$wago"
done
snapshot node > "$out/host-end.json"
