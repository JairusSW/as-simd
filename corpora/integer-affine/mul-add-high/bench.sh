#!/bin/sh
set -eu
arch=$1
mode=$2
root=build/mul-add-high
source=corpora/integer-affine/mul-add-high

if [ "$mode" = build ]; then
  export AS_SIMD_TARGET=$arch
  for engine in v8 jsc wago; do
    export AS_SIMD_ENGINE=$engine
    dir=$root/$arch/$engine
    mkdir -p "$dir"
    for profile in control candidate; do
      if [ "$profile" = control ]; then
        export AS_SIMD_XJB_DECIMAL_CARRY=0
      elif [ "$arch" = x64 ]; then
        unset AS_SIMD_XJB_DECIMAL_CARRY
      else
        export AS_SIMD_XJB_DECIMAL_CARRY=1
      fi
      node_modules/.bin/asc "$source/suite.ts" \
        --config none --enable simd -O3 --transform ./transform --exportRuntime \
        -o "$dir/$profile.wasm"
    done
  done
elif [ "$mode" = measure ]; then
  wago=$3
  out=$root/$arch/results
  mkdir -p "$out"
  for order in forward reverse; do
    node corpora/utf-length/swar-runs/measure.mjs "$root/$arch/v8" "$root/input" "$order" control candidate \
      > "$out/$arch-clean-words-node-$order.jsonl"
    bun corpora/utf-length/swar-runs/measure.mjs "$root/$arch/jsc" "$root/input" "$order" control candidate \
      > "$out/$arch-clean-words-bun-$order.jsonl"
    "$wago" "$root/$arch/wago" "$root/input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 control candidate \
      > "$out/$arch-clean-words-wago-$order.jsonl"
  done
else
  exit 2
fi
