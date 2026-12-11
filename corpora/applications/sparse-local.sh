#!/bin/sh
set -eu
case "$1" in
  build)
    for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
    export AS_SIMD_WORD_BYTE_COUNTS=0
    for target in portable x64; do
      for mode in off local; do
        AS_SIMD_TARGET=$target AS_SIMD_SPARSE_COUNTS=$mode node_modules/.bin/asc corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform -o "build/corpora/sparse-$target-$mode.wasm"
      done
    done
    for mode in off local; do
      AS_SIMD_INLINE_WORDS=masks AS_SIMD_SPARSE_COUNTS=$mode node_modules/.bin/asc corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform -o "build/corpora/sparse-masks-$mode.wasm"
      cmp "build/corpora/sparse-masks-$mode.wasm" "build/corpora/sparse-x64-$mode.wasm"
    done
    node corpora/check.mjs build/corpora/index-native.wasm build/corpora/sparse-portable-off.wasm build/corpora/sparse-portable-local.wasm build/corpora/sparse-x64-off.wasm build/corpora/sparse-x64-local.wasm
    ;;
  measure)
    dir=$2; runner=$3; input=$4; host=$5; target=$6
    bases="sparse-$target-off"
    if [ "$target" = x64 ]; then bases="$bases sparse-blocks"; else bases="$bases sparse-portable-off"; fi
    for engine in node bun; do for base in $bases; do for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/sparse-$target-local.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" "$input" 65536 4194304 > "$dir/$host-sparselocal-$engine-$base-$order.jsonl"
    done; done; done
    ;;
  *) exit 2 ;;
esac
