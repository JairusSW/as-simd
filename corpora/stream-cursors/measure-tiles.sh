#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
suite=stream-tiles
root=build/stream-tiles
profiles="plain hand loads8r tiles4 tiles8 tiles8r"
if [ "${1:-}" = --preset ]; then
  shift
  suite=stream-tile-preset
  profiles="plain hand auto"
elif [ "${1:-}" = --pairs ]; then
  shift
  suite=stream-pairs
  root=build/stream-pairs
  profiles="plain hand pairs4 pairs8 pairs8r pairs4m"
fi
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    for engine in node bun; do
      hint=v8
      if [ "$engine" = bun ]; then hint=jsc; fi
      dir="$root/$arch/$hint"
      for profile in $profiles; do
        first=$dir/control.wasm
        second=$dir/$profile.wasm
        if [ "$order" = reverse ]; then
          tmp=$first
          first=$second
          second=$tmp
        fi
        "$engine" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 33554432 \
          > "$out/$arch-$suite-$profile-$engine-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
      > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
