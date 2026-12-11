#!/bin/sh
set -eu
case "$1" in
  build)
    for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
    export AS_SIMD_WORD_BYTE_COUNTS=0
    AS_SIMD_TARGET=x64 AS_SIMD_SPARSE_COUNTS=1 node_modules/.bin/asc corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform -o build/corpora/sparse-blocks.wasm
    node corpora/check.mjs build/corpora/index-native.wasm build/corpora/sparse-blocks.wasm
    ;;
  measure)
    dir=$2; runner=$3; input=$4
    for engine in node bun; do for base in sparse-direct cohort-packed-masks; do for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/sparse-blocks.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" "$input" 65536 4194304 > "$dir/hub-sparseblocks-$engine-$base-$order.jsonl"
    done; done; done
    ;;
  *) exit 2 ;;
esac
