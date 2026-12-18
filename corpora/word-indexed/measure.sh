#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
input=$2
wago=$3
root=build/word-indexed-stream
sizes='65536 1048576'
case "${4:-0}" in
  1) root="$root/ordered"; sizes='128 1008 1048576' ;;
  locals) root="$root/locals"; sizes='128 65536 1048576' ;;
  multi) root="$root/multi"; sizes='128 65536 1048576'; export AS_SIMD_INDEXED_NATIVE=1 ;;
  ranges) root="$root/ranges"; export AS_SIMD_INDEXED_NATIVE=1 ;;
  swar-bytes) root="$root/swar-bytes"; export AS_SIMD_INDEXED_NATIVE=1 ;;
  native|native-locals|native-ranges|native-bytes) root="$root/$4"; export AS_SIMD_INDEXED_NATIVE=1 ;;
esac
root=${AS_SIMD_INDEXED_ROOT:-$root}
sizes=${AS_SIMD_INDEXED_SIZES:-$sizes}
out=${AS_SIMD_INDEXED_RESULTS:-"$root/results/$arch"}
suite=word-indexed-stream
mkdir -p "$out"
export AS_SIMD_COHORT_ROUND_BYTES=4194304 AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
for size in $sizes; do
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir="$root/$arch/$engine"
      for base in control plain hand; do
        profile=auto
        if [ "$base" != control ]; then profile="auto-$base"; fi
        if [ "$order" = forward ]; then set -- "$base" auto; else set -- auto "$base"; fi
        "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" \
          "$AS_SIMD_COHORT_ROUND_BYTES" > "$out/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$out/$arch-$suite-wago-$order-$size.jsonl"
  done
done
