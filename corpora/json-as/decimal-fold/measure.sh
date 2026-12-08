#!/bin/sh
set -eu
modules=$1
payloads=$2
schemas=$3
host=$4
out=$5
wago=${6:-}
suite=${7:-auto}
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  if [ "$suite" = hand ]; then bases=current; modes="0 1 2"; else bases="plain current"; modes="gp simd"; fi
  for mode in $modes; do
    for base in $bases; do
      set -- "$modules/canada-$base.wasm" "$modules/canada-$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      for engine in $engines; do
        if [ "$suite" = hand ]; then stem="hand-$mode"; else stem="$base-$mode"; fi
        "$engine" corpora/json-as/models.mjs "$@" "$payloads/canada.min.json" \
          "--schema=$schemas/canada.schema.json" > "$out/$host-json-number-$stem-$engine-$order.jsonl"
      done
    done
  done
  if [ -n "$wago" ]; then
    "$wago" "$modules" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      canada plain current gp simd 0 1 2 > "$out/$host-json-number-wago-$order.jsonl"
  fi
done
