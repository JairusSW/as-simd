#!/bin/sh
set -eu
dir=$1
input=$2
host=$3
out=$4
runner=${5:-}
mkdir -p "$out"
for order in forward reverse; do
  set -- plain current hand2 hand4 auto2 auto4 offset4
  for engine in node bun; do
    "$engine" corpora/utf-as/validator/run.mjs "$dir" "$input" "$order" "$@" \
      > "$out/$host-utf-validator-final-$engine-$order.jsonl"
  done
  if [ -n "$runner" ]; then
    "$runner" "$dir" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@" \
      > "$out/$host-utf-validator-final-wago-$order.jsonl"
  fi
done
