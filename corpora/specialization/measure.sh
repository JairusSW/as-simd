#!/bin/sh
set -eu
dir=$1; runner=$2; payload=$3; host=$4
shift 4
models="$*"
for engine in node bun; do
  for model in $models; do
    for order in forward reverse; do
      set -- "$dir/$model-off.wasm" "$dir/$model-on.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      if [ "$model" = encoder ]; then
        "$engine" "$runner/vector-equality/utf.mjs" "$@"
      else
        "$engine" "$runner/json-as/models.mjs" "$@" "$payload/$model.min.json" "--schema=$dir/$model.schema.json"
      fi > "$dir/$host-specialize-$engine-$model-$order.jsonl"
    done
  done
done
