#!/bin/sh
set -eu
arch=$1
runner=$2
root=${COPY_RUNS_DIR:-build/clean-copy-runs}
case "${COPY_RUNS_BULK:-0}" in
  1) set -- packed bulk ;;
  tiles) set -- packed bulk tiled ;;
  *) set -- native polyfill packed ;;
esac
out=$root/$arch/results
modules=$root/$arch
inputs=$root/input
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for order in forward reverse; do
  for runtime in node bun; do
    "$runtime" corpora/first-match/measure-copy-runs.mjs "$modules" "$inputs" "$order" > "$out/$runtime-$order.jsonl"
  done
  "$runner" "$modules" "$inputs" "$order" "$revision" "$@" > "$out/wago-$order.jsonl"
done
