#!/bin/sh
set -eu
arch=$1
payloads=$2
out=$3
wago=${4:-}
shift 4
if [ "$#" -eq 0 ]; then set -- plain three reload three-two early-three; fi
modes="$*"
baseline=${UTF_FIXED_BASELINE:-control}
mkdir -p "$out"
export UTF_BENCH_DECODE_ONLY=1 UTF_BENCH_FIXED_WIDTH=1
for order in forward reverse; do
  for engine in node bun; do
    profile=v8
    if [ "$engine" = bun ]; then profile=jsc; fi
    dir="build/utf-fixed-width/$arch-$profile"
    for mode in $modes; do
      set -- "$dir/$baseline.wasm" "$dir/$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/utf-as/run.mjs "$@" > "$out/$engine-$mode-text-$order.jsonl"
      UTF_BENCH_PAYLOADS="$payloads" "$engine" corpora/utf-as/run.mjs "$@" > "$out/$engine-$mode-files-$order.jsonl"
    done
  done
  if [ -n "$wago" ]; then
    "$wago" "build/utf-fixed-width/$arch-wago" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      "$baseline" $modes > "$out/wago-$order.jsonl"
  fi
done
