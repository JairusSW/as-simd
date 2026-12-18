#!/bin/sh
set -eu
arch=$1
mode=$2
root=build/repeated-scans
source=corpora/first-match/repeated

if [ "$mode" = build ]; then
  export AS_SIMD_TARGET=$arch
  for engine in v8 jsc wago; do
    export AS_SIMD_ENGINE=$engine
    dir=$root/$arch/$engine
    mkdir -p "$dir"
    for profile in control mask word; do
      schedule=$profile
      if [ "$profile" = control ]; then schedule=0; fi
      AS_SIMD_JSON_SPACE_EXIT=$schedule node_modules/.bin/asc "$source/scan.ts" \
        --config none --enable simd -O3 --transform ./transform --exportRuntime \
        -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    done
    node_modules/.bin/asc "$source/hand.ts" --config none --enable simd -O3 --exportRuntime -o "$dir/hand.wasm"
  done
elif [ "$mode" = measure ]; then
  wago=$3
  out=$root/$arch/results
  mkdir -p "$out"
  for order in forward reverse; do
    node corpora/utf-length/swar-runs/measure.mjs "$root/$arch/v8" "$root/input" "$order" control mask word hand \
      > "$out/$arch-clean-words-node-$order.jsonl"
    bun corpora/utf-length/swar-runs/measure.mjs "$root/$arch/jsc" "$root/input" "$order" control mask word hand \
      > "$out/$arch-clean-words-bun-$order.jsonl"
    "$wago" "$root/$arch/wago" "$root/input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 control mask word hand \
      > "$out/$arch-clean-words-wago-$order.jsonl"
  done
else
  exit 2
fi
