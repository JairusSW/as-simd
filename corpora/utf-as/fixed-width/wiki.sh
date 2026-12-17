#!/bin/sh
set -eu
arch=$1
payloads=$2
out=$3
wago=${4:-}
shift 4
baseline=${UTF_FIXED_BASELINE:-control}
root=${UTF_FIXED_ROOT:-build/utf-fixed-width}
mkdir -p "$out"
export UTF_BENCH_WIKIPEDIA="$payloads"
if [ "${UTF_BENCH_ENCODE_ONLY:-0}" != 1 ]; then export UTF_BENCH_DECODE_ONLY=1; fi
for order in forward reverse; do
  for engine in node bun; do
    profile=v8
    if [ "$engine" = bun ]; then profile=jsc; fi
    dir="$root/$arch-$profile"
    for mode in "$@"; do
      if [ "$order" = reverse ]; then
        "$engine" corpora/utf-as/run.mjs "$dir/$mode.wasm" "$dir/$baseline.wasm" > "$out/$engine-$mode-wiki-$order.jsonl"
      else
        "$engine" corpora/utf-as/run.mjs "$dir/$baseline.wasm" "$dir/$mode.wasm" > "$out/$engine-$mode-wiki-$order.jsonl"
      fi
    done
  done
  if [ -n "$wago" ]; then
    "$wago" "$root/$arch-wago" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      "$baseline" "$@" > "$out/wago-plain-wiki-$order.jsonl"
  fi
done
