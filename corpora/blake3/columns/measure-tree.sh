#!/bin/sh
set -eu
arch=$1
engine=$2
out=$3
wago=${4:-}
dir="build/blake-tree/$arch-$engine"
mkdir -p "$out"
for order in forward reverse; do
  case "$engine" in
    v8) node corpora/blake3/run.mjs "$dir" "$order" batch-tree ;;
    jsc) bun corpora/blake3/run.mjs "$dir" "$order" batch-tree ;;
    wago) "$wago" "$dir" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 batch-tree ;;
    *) exit 2 ;;
  esac > "$out/$arch-$engine-$order.jsonl"
done
