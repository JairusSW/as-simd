#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
base=build/projected-byte-sets/qualification
dir="$base/$arch/wago"
inputs=build/corpora/json-window/upstream/assembly/__benches__/payloads
rev=227dfd64ddb3760ae8547eb69a27da38c6cd8676
runner="$base/$arch/json-wago"
case "$action" in
  build)
    sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/json-as/window-scan/wago.go "$rev"
    ;;
  measure)
    out="$dir/results"
    mkdir -p "$out"
    for order in forward reverse; do
      for model in canada citm_catalog twitter; do
        for operation in parse serialize; do
          AS_SIMD_JSON_PHASE="$operation" "$runner/wago" "$dir" "$inputs" "$order" "$rev" "$model" 0 1
        done > "$out/$model-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
