#!/bin/sh
set -eu
case "$1" in
  build)
    out=build/corpora
    for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
    export AS_SIMD_WORD_BYTE_COUNTS=0
    for profile in masks inline ctors current control; do
      if [ "$profile" = inline ]; then export AS_SIMD_INLINE_WORDS=1; fi
      if [ "$profile" = ctors ]; then export AS_SIMD_INLINE_WORDS=0; fi
      if [ "$profile" = current ]; then export AS_SIMD_WORD_CONSTRUCTORS=0; fi
      if [ "$profile" = control ]; then
        export AS_SIMD_WORD_SHUFFLES=0 AS_SIMD_WORD_REDUCTIONS=0 AS_SIMD_REUSE_BITWISE=0
      fi
      AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform -o "$out/cohort-packed-$profile.wasm"
    done
    (
      for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
      export AS_SIMD_WORD_BYTE_COUNTS=0
      AS_SIMD_TARGET=x64 AS_SIMD_SPARSE_COUNTS=1 AS_SIMD_SPARSE_BLOCKS=0 node_modules/.bin/asc corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform -o "$out/sparse-direct.wasm"
    )
    node corpora/applications/sparse-counts.mjs "$out/cohort-packed-masks.wasm" "$out/cohort-sparse.wasm"
    node corpora/check.mjs "$out/index-native.wasm" "$out/sparse-direct.wasm" "$out/cohort-sparse.wasm" "$out/cohort-packed-current.wasm" "$out/cohort-packed-control.wasm" "$out/cohort-packed-ctors.wasm" "$out/cohort-packed-inline.wasm" "$out/cohort-packed-masks.wasm"
    ;;
  measure)
    dir=$2; runner=$3; input=$4
    series=packedcohort; candidate=cohort-packed-current; control=cohort-packed-control
    if [ "${5:-}" = ctors ]; then series=ctorcohort; candidate=cohort-packed-ctors; control=cohort-packed-current; fi
    if [ "${5:-}" = inline ]; then series=inlinecohort; candidate=cohort-packed-inline; control=cohort-packed-ctors; fi
    if [ "${5:-}" = masks ]; then series=maskcohort; candidate=cohort-packed-masks; control=cohort-packed-ctors; fi
    for engine in node bun; do
      for base in "$control" index-native; do
        for order in forward reverse; do
          set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$engine" "$runner" "$@" "$input" 65536 1048576 > "$dir/hub-$series-$engine-$base-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
