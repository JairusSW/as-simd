#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=${2:-measure}
root=build/end-pipeline
out="$root/$arch"
export AS_SIMD_COHORT_DIR="$out"
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
export AS_SIMD_COHORT_SWAR=0
for engine in v8 jsc wago; do
  alternatives=
  if ! cmp -s "$out/$engine.wasm" "$out/compact-$engine.wasm"; then
    alternatives="compact-$engine"
  fi
  export AS_SIMD_COHORT_ALTERNATIVES="$alternatives"
  case "$action" in
    measure) sh corpora/cohort/measure.sh "$arch" "$root/input.json" "$out/results" "$engine" "$out/runtime/wago" ;;
    report) node corpora/cohort/report.mjs "$arch" "$root/input.json" "$out/results" "$engine" > "$out/$engine-summary.jsonl" ;;
    *) exit 2 ;;
  esac
done
