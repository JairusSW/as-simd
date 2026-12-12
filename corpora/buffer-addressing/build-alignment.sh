#!/bin/sh
set -eu
arch=$1
root="build/byte-alignment/$arch"
src=corpora/buffer-addressing/byte-alignment.ts
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  dir="$root/$engine"
  mkdir -p "$dir"
  for profile in control align4 align8; do
    width="${profile#align}"
    if [ "$profile" = control ]; then width=0; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ALIGN_BYTE_MAPS="$width" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --transform ./transform \
      -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  done
  for width in 4 8; do
    test "$(rg -c 'loop \$.*as-simd-aligned-group$' "$dir/align$width.wat")" -eq 4
  done
  node corpora/stream-order/traps.mjs --large-groups "$dir/control.wasm" "$dir/align4.wasm" "$dir/align8.wasm"
done
