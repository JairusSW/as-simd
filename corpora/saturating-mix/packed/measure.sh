#!/bin/sh
set -eu
arch=$1
input=$2
output=$3
runner=${4:-}
mkdir -p "$output"
for order in forward reverse; do
  for runtime in node bun; do
    profile=v8
    if [ "$runtime" = bun ]; then profile=jsc; fi
    dir="build/packed-saturation/$arch-$profile"
    for mode in plain mask subtract predicted auto branch split split-control store store-branch; do
      base=control
      candidate=$mode
      case "$mode" in
        split) base=auto ;;
        split-control) candidate=split ;;
        store-branch) base=branch; candidate=store ;;
      esac
      for stem in tone loud noise; do
        set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input/$stem.pcm" 65536 16777216 \
          > "$output/$runtime-$mode-$stem-$order.jsonl"
      done
    done
  done
  if [ -n "$runner" ]; then
    for stem in tone loud noise; do
      "$runner" "build/packed-saturation/$arch-wago" "$input/$stem.pcm" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 packed-saturation-experiments > "$output/wago-$stem-$order.jsonl"
    done
  fi
done
