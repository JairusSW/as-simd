#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check or measure}
arch=${2:?arm64 or x64}
shift 2
if [ "$#" -eq 0 ]; then set -- canada citm_catalog twitter; fi
base=build/projected-byte-sets/qualification
dir="$base/$arch/wago"
inputs=build/corpora/json-window/upstream/assembly/__benches__/payloads
rev=${AS_SIMD_JSON_WAGO_REVISION:-b5d7fd131a4080d465c56de1ddd0265849398e8e}
runner="$base/$arch/json-wago"
case "$action" in
  build)
    sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/json-as/window-scan/wago.go "$rev"
    printf '%s\n' "$rev" > "$runner/revision"
    ;;
  check)
    test "$(cat "$runner/revision")" = "$rev"
    for model do
      "$runner/wago" "$dir" "$inputs" check "$rev" "$model" 0 1
    done
    ;;
  measure)
    test "$(cat "$runner/revision")" = "$rev"
    out="$dir/results"
    mkdir -p "$out"
    for order in forward reverse; do
      for model do
        for operation in parse serialize; do
          AS_SIMD_JSON_PHASE="$operation" "$runner/wago" "$dir" "$inputs" "$order" "$rev" "$model" 0 1
        done > "$out/$model-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
