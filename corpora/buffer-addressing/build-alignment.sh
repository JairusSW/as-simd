#!/bin/sh
set -eu
arch=$1
suite=${2:-byte}
case "$suite" in
  byte) kernels=4; root=build/byte-alignment; source=byte-alignment; profiles="align4 align8" ;;
  lane) kernels=6; root=build/lane-alignment; source=lane-alignment; profiles="align4 align8" ;;
  anchor) kernels=6; root=build/alignment-anchor; source=lane-alignment; profiles="store4 load4" ;;
  *) exit 2 ;;
esac
src="corpora/buffer-addressing/$source.ts"
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  dir="$root/$arch/$engine"
  mkdir -p "$dir"
  for profile in control $profiles; do
    unset AS_SIMD_ALIGNMENT_ANCHOR
    case "$profile" in
      control) width=0 ;;
      align8) width=8 ;;
      align4) width=4 ;;
      store4|load4) width=4; export AS_SIMD_ALIGNMENT_ANCHOR="${profile%4}" ;;
    esac
    if [ "$suite" != byte ]; then
      export AS_SIMD_ALIGN_LANE_MAPS="$width"
    else
      unset AS_SIMD_ALIGN_LANE_MAPS
      export AS_SIMD_ALIGN_BYTE_MAPS="$width"
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --transform ./transform \
      -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  done
  set -- "$dir/control.wasm"
  for profile in $profiles; do
    test "$(rg -c 'loop \$.*as-simd-aligned-group$' "$dir/$profile.wat")" -eq "$kernels"
    set -- "$@" "$dir/$profile.wasm"
  done
  node corpora/stream-order/traps.mjs --large-groups "$@"
done
