#!/bin/sh
set -eu
dir=$1
if [ "${2:-}" = reuse ]; then
  for order in forward reverse; do
    set -- "$dir/swar-assignments.wasm" "$dir/swar-reuse.wasm"
    if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
    node corpora/applications/run.mjs "$@" build/twitter.min.json 65536 1048576 > "build/arm64-chacha20-reuse-node-$order.jsonl"
  done
  exit
fi
for base in swar swar-values plain; do
  for order in forward reverse; do
    set -- "$dir/$base.wasm" "$dir/swar-assignments.wasm"
    if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
    node corpora/applications/run.mjs "$@" build/twitter.min.json 65536 1048576 > "build/arm64-chacha20-assignments-node-$base-$order.jsonl"
  done
done
