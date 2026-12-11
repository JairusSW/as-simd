#!/bin/sh
set -eu
arch=$1
inputs=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- plain simd control group4 group8 group16 entry8 hand; fi
dir="build/swar-clean-runs/$arch"
mkdir -p "$out"
for order in forward reverse; do
  for runtime in node bun; do
    "$runtime" corpora/utf-length/swar-runs/measure.mjs "$dir" "$inputs" "$order" "$@" \
      > "$out/$arch-clean-words-$runtime-$order.jsonl"
  done
  "$wago" "$dir" "$inputs" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@" \
    > "$out/$arch-clean-words-wago-$order.jsonl"
done
