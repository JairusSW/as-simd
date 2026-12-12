#!/bin/sh
set -eu
arch=$1
engine=$2
out=$3
wago=${4:-}
mode=${5:-tree}
dir="build/blake-$mode/$arch-$engine"
mkdir -p "$out"
for order in forward reverse; do
  case "$engine" in
    v8) node corpora/blake3/run.mjs "$dir" "$order" "batch-$mode" ;;
    jsc) bun corpora/blake3/run.mjs "$dir" "$order" "batch-$mode" ;;
    wago) "$wago" "$dir" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "batch-$mode" ;;
    *) exit 2 ;;
  esac > "$out/$arch-$engine-$order.jsonl"
done
