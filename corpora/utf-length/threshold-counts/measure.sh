#!/bin/sh
set -eu
out=${1:?module directory}
inputs=${2:?UTF-16 inputs}
results="$out/results"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$results"
for fixture in ascii bmp supplementary crossing canada twitter; do
  input="$inputs/$fixture.utf16le"
  for order in forward reverse; do
    "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" utf16-threshold-counts \
      > "$results/wago-$fixture-$order.jsonl"
    for engine in v8 jsc; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for profile in plain hand narrow mixed default; do
        set -- "$out/$engine/control.wasm" "$out/$engine/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/utf-length/groups/run.mjs "$input" "$@" \
          > "$results/$engine-$profile-$fixture-$order.jsonl"
      done
    done
  done
done
