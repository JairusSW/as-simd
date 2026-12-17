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
root=${UTF_FIXED_ROOT:-build/utf-fixed-width}
mkdir -p "$out"
export UTF_BENCH_FIXED_WIDTH=1
if [ "${UTF_BENCH_ENCODE_ONLY:-0}" != 1 ]; then export UTF_BENCH_DECODE_ONLY=1; fi
for order in forward reverse; do
  for engine in node bun; do
    profile=v8
    if [ "$engine" = bun ]; then profile=jsc; fi
    dir="$root/$arch-$profile"
    for mode in $modes; do
      set -- "$dir/$baseline.wasm" "$dir/$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/utf-as/run.mjs "$@" > "$out/$engine-$mode-text-$order.jsonl"
      UTF_BENCH_PAYLOADS="$payloads" "$engine" corpora/utf-as/run.mjs "$@" > "$out/$engine-$mode-files-$order.jsonl"
      if [ "${UTF_FIXED_LATE:-0}" = 1 ]; then
        UTF_BENCH_LATE_RUNS=1 "$engine" corpora/utf-as/run.mjs "$@" > "$out/$engine-$mode-late-$order.jsonl"
      fi
    done
  done
  if [ -n "$wago" ]; then
    UTF_BENCH_LATE_RUNS=${UTF_FIXED_LATE:-${UTF_BENCH_LATE_RUNS:-0}} "$wago" "$root/$arch-wago" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      "$baseline" $modes > "$out/wago-$order.jsonl"
  fi
done
