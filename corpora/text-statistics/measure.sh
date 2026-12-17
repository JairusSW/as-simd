#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=${4:-}
modules=${AS_SIMD_TEXT_MODULES:-build/text-statistics}
base=plain
candidates="control hand hand-mixed fused mixed batch"
suite=text-statistics
wagoSuffix=
if [ "${5:-}" = hand ]; then
  base=hand-batch
  candidates=batch
  suite=text-statistics-hand
  wagoSuffix=-batch-hand
elif [ "${5:-}" = words ]; then
  modules=build/text-words
  base=direct
  candidates="plain fused batch packed fused-packed"
  suite=word-text-statistics
elif [ "${5:-}" = word-hand ]; then
  modules=build/text-words
  base=hand-words
  candidates="fused batch fused-packed"
  suite=word-text-hand
elif [ "${5:-}" = word-shared ]; then
  modules=build/text-words
  base=hand-words
  candidates="batch fused-packed batch-shared pack-shared"
  suite=word-text-shared
elif [ "${5:-}" = table ]; then
  base=default
  candidates="table table-mixed"
  suite=text-statistics-table
elif [ "${5:-}" = banks ]; then
  base=default
  candidates="banks2 banks4 short short-banks2"
  suite=text-statistics-banks
elif [ "${5:-}" = groups ]; then
  base=default
  candidates="sum2 sum4"
  suite=text-statistics-groups
elif [ "${5:-}" = gp ]; then
  base=default
  candidates=batch-gp
  suite=text-statistics-gp
fi
mkdir -p "$out"
if [ "${5:-}" = shared ]; then
  dir=build/text-statistics/$arch-jsc
  for size in 1024 65536 1048576; do
    for compare in plain hand-batch batch; do
      for order in forward reverse; do
        set -- "$dir/$compare.wasm" "$dir/batch-shared.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        bun corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-jsc-$compare-share-$order-$size.jsonl"
      done
    done
  done
  exit
fi
for engine in v8 jsc wago; do
  dir="$modules/$arch-$engine"
  if [ "$engine" = wago ] && [ -z "$wago" ]; then continue; fi
  for size in ${AS_SIMD_TEXT_BYTES:-1024 65536 1048576}; do
    for order in forward reverse; do
      if [ "$engine" = wago ]; then
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
          > "$out/$arch-wago$wagoSuffix-$order-$size.jsonl"
        continue
      fi
      case "$engine" in v8) program=node;; jsc) program=bun;; esac
      for profile in $candidates; do
        set -- "$dir/$base.wasm" "$dir/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        label=$profile
        if [ "$base" = hand-batch ]; then label=batch-hand; fi
        "$program" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-$engine-$label-$order-$size.jsonl"
      done
    done
  done
done
