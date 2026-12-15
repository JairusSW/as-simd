#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=${4:-}
shift 4
profiles="plain hand current tree2 tree4 tree-load4"
pairs="plain:hand plain:tree4 hand:tree4 plain:tree-load4 hand:tree-load4 current:tree2 current:tree4 current:tree-load4"
if [ "${1:-}" = --preset ]; then
  shift
  profiles="plain hand current default portable"
  pairs="plain:default hand:default current:default plain:portable"
fi
if [ "${1:-}" = --indexed ]; then
  shift
  profiles="plain hand current auto"
  pairs="plain:auto hand:auto current:auto"
fi
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
mkdir -p "$out"
for engine in v8 jsc wago; do
  target=$arch-$engine
  dir="${AS_SIMD_WIDE_DIR:-build/wide-windows}/$target"
  case "$engine" in v8) command=node;; jsc) command=bun;; wago) [ -n "$wago" ] || continue;; esac
  for size in "$@"; do
    for order in forward reverse; do
      if [ "$engine" = wago ]; then
        AS_SIMD_WINDOW_SUITE=wide AS_SIMD_WINDOW_BYTES="$size" "$wago" "$dir" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles \
          > "$out/$target-$order-$size.jsonl"
        continue
      fi
      for pair in $pairs; do
        base=${pair%:*}
        candidate=${pair#*:}
        first=$dir/$base.wasm
        second=$dir/$candidate.wasm
        if [ "$order" = reverse ]; then first=$second; second=$dir/$base.wasm; fi
        "$command" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 16777216 \
          > "$out/$target-$base-to-$candidate-$order-$size.jsonl"
      done
    done
  done
done
