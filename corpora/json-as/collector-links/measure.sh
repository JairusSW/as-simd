#!/bin/sh
set -eu
# Run from the benchmark workspace inside the host timing lock.
name=$1
for engine in node bun; do
  for mode in store both; do
    for order in forward reverse; do
      a=$name-sample-x64.wasm
      b=$name-links-$mode.wasm
      if test "$order" = reverse; then a=$name-links-$mode.wasm; b=$name-sample-x64.wasm; fi
      "$engine" corpora/json-as/models.mjs "$a" "$b" "$name.min.json" --schema="$name.schema.json" \
        > "hub-links-$name-$engine-$mode-$order.jsonl"
    done
  done
done
