#!/bin/sh
set -eu
arch=$1
suite=${2:-byte}
case "$suite" in byte) kernels=4 ;; lane) kernels=6 ;; *) exit 2 ;; esac
root="build/$suite-alignment/$arch"
src="corpora/buffer-addressing/$suite-alignment.ts"
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  dir="$root/$engine"
  mkdir -p "$dir"
  for profile in control align4 align8; do
    width="${profile#align}"
    if [ "$profile" = control ]; then width=0; fi
    if [ "$suite" = lane ]; then
      export AS_SIMD_ALIGN_LANE_MAPS="$width"
    else
      unset AS_SIMD_ALIGN_LANE_MAPS
      export AS_SIMD_ALIGN_BYTE_MAPS="$width"
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --transform ./transform \
      -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  done
  for width in 4 8; do
    test "$(rg -c 'loop \$.*as-simd-aligned-group$' "$dir/align$width.wat")" -eq "$kernels"
  done
  node corpora/stream-order/traps.mjs --large-groups "$dir/control.wasm" "$dir/align4.wasm" "$dir/align8.wasm"
done
