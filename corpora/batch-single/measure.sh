#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
suite=batch-single
profiles="plain hand hand-batch lanes2 lanes4 lanes8"
case "${1:-}" in
  --refine) shift; suite=batch-single-refine; profiles="simple compare" ;;
  --misses) shift; suite=batch-single-misses; profiles="hand misses" ;;
esac
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
root=build/batch-single/$arch
if [ "$suite" = batch-single-misses ]; then root=build/batch-single-misses/$arch; fi
mkdir -p "$out"
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir="$root/$engine"
      for profile in $profiles; do
        set -- "$dir/control.wasm" "$dir/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
      done
    done
    if [ "$suite" = batch-single-misses ]; then continue; fi
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
      > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
