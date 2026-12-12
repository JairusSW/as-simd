#!/bin/sh
set -eu
target=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
engine=${target#*-}
dir=${AS_SIMD_BLEND_DIR:-build/frame-blend-signed}/$target
case "$engine" in
  v8) runtime=node ;;
  jsc) runtime=bun ;;
  wago) ;;
  *) exit 2 ;;
esac
mkdir -p "$out"
for size do
  for order in forward reverse; do
    if [ "$engine" = wago ]; then
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 signed-blend > "$out/$target-$order-$size.jsonl"
      continue
    fi
    for base in plain hand shift; do
      first="$dir/$base.wasm"
      second="$dir/auto.wasm"
      if [ "$order" = reverse ]; then first="$dir/auto.wasm"; second="$dir/$base.wasm"; fi
      "$runtime" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 33554432 \
        > "$out/$target-$base-$order-$size.jsonl"
    done
  done
done
