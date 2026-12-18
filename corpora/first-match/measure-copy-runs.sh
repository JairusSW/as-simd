#!/bin/sh
set -eu
arch=$1
runner=$2
root=build/clean-copy-runs
out=$root/$arch/results
modules=$root/$arch
inputs=$root/input
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for order in forward reverse; do
  for runtime in node bun; do
    "$runtime" corpora/first-match/measure-copy-runs.mjs "$modules" "$inputs" "$order" > "$out/$runtime-$order.jsonl"
  done
  "$runner" "$modules" "$inputs" "$order" "$revision" native polyfill packed > "$out/wago-$order.jsonl"
done
