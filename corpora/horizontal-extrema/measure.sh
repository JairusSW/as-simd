#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
input=$2
runner=$3
action=${4:-measure}
root=build/horizontal-extrema
if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then root="$root-indexed"; fi
out="$root/results"
mkdir -p "$out"
for size in ${AS_SIMD_EXTREMA_SIZES:-512 65536 1048576}; do
  if [ "$action" = check ]; then
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" check \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 horizontal-extrema
    continue
  fi
  for order in forward reverse; do
    for engine in node bun; do
      profile=v8
      if [ "$engine" = bun ]; then profile=jsc; fi
      dir="$root/$arch/$profile"
      for mode in one two four four-hand four-plain; do
        base=control
        candidate=$mode
        if [ "$mode" = four-hand ]; then base=hand; candidate=four; fi
        if [ "$mode" = four-plain ]; then base=plain; candidate=four; fi
        if [ "$order" = forward ]; then set -- "$base" "$candidate"; else set -- "$candidate" "$base"; fi
        "$engine" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
          > "$out/$arch-horizontal-extrema-$mode-$engine-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 horizontal-extrema \
      > "$out/$arch-horizontal-extrema-wago-$order-$size.jsonl"
  done
done
