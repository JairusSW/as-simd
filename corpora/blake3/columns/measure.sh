#!/bin/sh
set -eu
dir=$1
out=$2
host=$3
wago=${4:-}
suite=${5:-columns}
mkdir -p "$out"
if [ -n "$wago" ]; then
  ps -eo pcpu,comm --sort=-pcpu | head -12 > "$out/$host-blake-$suite-host.txt"
fi
for order in forward reverse; do
  for engine in node bun; do
    "$engine" corpora/blake3/run.mjs "$dir" "$order" "$suite" \
      > "$out/$host-blake-$suite-$engine-$order.jsonl"
  done
  if [ -n "$wago" ]; then
    "$wago" "$dir" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
      > "$out/$host-blake-$suite-wago-$order.jsonl"
  fi
done
if [ -n "$wago" ]; then
  ps -eo pcpu,comm --sort=-pcpu | head -12 >> "$out/$host-blake-$suite-host.txt"
fi
