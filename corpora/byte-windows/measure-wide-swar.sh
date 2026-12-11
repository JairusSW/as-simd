#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=${4:-}
shift 4
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
mkdir -p "$out"
for engine in v8 jsc wago; do
  target=$arch-$engine
  dir=build/wide-swar/$target
  case "$engine" in v8) command=node;; jsc) command=bun;; wago) [ -n "$wago" ] || continue;; esac
  for size in "$@"; do
    for order in forward reverse; do
      if [ "$engine" = wago ]; then
        AS_SIMD_WINDOW_SUITE=wide AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES=4194304 \
          "$wago" "$dir" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
          native fallback packed hand tree seeded > "$out/$target-$order-$size.jsonl"
        continue
      fi
      for pair in fallback:packed packed:tree packed:seeded hand:tree hand:seeded native:tree native:seeded; do
        base=${pair%:*}
        candidate=${pair#*:}
        first=$dir/$base.wasm
        second=$dir/$candidate.wasm
        if [ "$order" = reverse ]; then first=$second; second=$dir/$base.wasm; fi
        "$command" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 4194304 \
          > "$out/$target-$base-to-$candidate-$order-$size.jsonl"
      done
    done
  done
done
