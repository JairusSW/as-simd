#!/bin/sh
set -eu
arch=$1
root=build/crc16-reflected/$arch
mkdir -p "$root"
export AS_SIMD_TARGET=$arch
for engine in v8 jsc wago; do
  export AS_SIMD_ENGINE=$engine
  dir=$root/$engine
  mkdir -p "$dir"
  for mode in plain native portable; do
    case "$mode" in
      plain) set -- --enable simd ;;
      native) set -- --enable simd --transform ./transform ;;
      portable) set -- --disable simd --transform ./transform ;;
    esac
    node_modules/.bin/asc corpora/checksums/reflected.ts --config none -O3 --exportRuntime "$@" \
      -o "$dir/recurrence-$mode.wasm" -t "$dir/recurrence-$mode.wat"
  done
  node_modules/.bin/asc corpora/checksums/slice.ts --config none -O3 --exportRuntime \
    -o "$dir/recurrence-slice.wasm"
done
