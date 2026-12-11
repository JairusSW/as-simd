#!/bin/sh
set -eu
arch=$1
engine=$2
input=$3
out=$4
shift 4
dir=build/map-fanout/$arch-$engine
mkdir -p "$out"
case "$engine" in
  v8) program=node ;;
  jsc) program=bun ;;
  wago) program=${WAGO_STREAM_RUNNER:?Set WAGO_STREAM_RUNNER to the stream benchmark executable} ;;
  *) exit 2 ;;
esac
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
for size in "$@"; do
  for order in forward reverse; do
    if [ "$engine" = wago ]; then
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$program" "$dir" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 map-outputs \
        > "$out/$arch-wago-$order-$size.jsonl"
      continue
    fi
    for profile in control hand hand4 hand-mixed interleaved grouped mixed extract; do
      first=$dir/plain.wasm
      second=$dir/$profile.wasm
      if [ "$order" = reverse ]; then first=$second; second=$dir/plain.wasm; fi
      "$program" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 33554432 2 \
        > "$out/$arch-$engine-$profile-$order-$size.jsonl"
    done
  done
done
