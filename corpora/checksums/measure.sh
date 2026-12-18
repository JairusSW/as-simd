#!/bin/sh
set -eu
arch=$1
wago=$2
root=build/crc16-reflected
out=$root/$arch/results
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
set -- recurrence-plain recurrence-native recurrence-portable recurrence-slice
mkdir -p "$out"
for order in forward reverse; do
  node corpora/utf-length/swar-runs/measure.mjs "$root/$arch/v8" "$root/input" "$order" "$@" \
    > "$out/$arch-clean-words-node-$order.jsonl"
  bun corpora/utf-length/swar-runs/measure.mjs "$root/$arch/jsc" "$root/input" "$order" "$@" \
    > "$out/$arch-clean-words-bun-$order.jsonl"
  "$wago" "$root/$arch/wago" "$root/input" "$order" "$revision" "$@" \
    > "$out/$arch-clean-words-wago-$order.jsonl"
done
