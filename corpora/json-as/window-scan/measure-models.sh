#!/bin/sh
set -eu
dir=$1
inputs=$2
schemas=$3
out=$4
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  for name in canada citm_catalog twitter; do
    for mode in 1 prefix4; do
      for base in 0 plain; do
        for engine in $engines; do
          set -- "$dir/$name-$base.wasm" "$dir/$name-$mode.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$engine" corpora/json-as/models.mjs "$@" "$inputs/$name.min.json" \
            --schema="$schemas/$name.schema.json" \
            > "$out/hub-json-window-model-$name-$base-$mode-$engine-$order.jsonl"
        done
      done
    done
  done
done
