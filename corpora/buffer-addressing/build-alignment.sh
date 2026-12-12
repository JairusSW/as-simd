#!/bin/sh
set -eu
arch=$1
suite=${2:-byte}
case "$suite" in
  byte) kernels=4; root=build/byte-alignment; source=byte-alignment; profiles="align4 align8" ;;
  lane) kernels=6; root=build/lane-alignment; source=lane-alignment; profiles="align4 align8" ;;
  anchor) kernels=6; root=build/alignment-anchor; source=lane-alignment; profiles="store4 load4" ;;
  in-place) kernels=10; root=build/alignment-in-place; source=alignment-in-place; profiles="place4" ;;
  selected) kernels=10; root=build/alignment-selected; source=alignment-in-place; profiles="current" ;;
  unary) kernels=4; root=build/alignment-unary; source=alignment-unary; profiles="current" ;;
  width) kernels=10; root=build/alignment-width; source=alignment-in-place; profiles="align1 align2 align4" ;;
  *) exit 2 ;;
esac
src="corpora/buffer-addressing/$source.ts"
asc=node_modules/.bin/asc
if [ "$suite" = selected ]; then
  if [ "$arch" != arm64 ]; then
    printf '%s\n' 'The selected alignment profiles target ARM64.' >&2
    exit 2
  fi
  prior="$root/prior"
  mkdir -p "$prior"
  git archive 3f3d02b5 assembly transform/lib transform/package.json | tar -xf - -C "$prior"
fi
engines="v8 jsc wago"
case "$suite" in
  unary) [ "$arch" = arm64 ] || exit 2; engines="v8 jsc" ;;
  width) [ "$arch" = arm64 ] || exit 2 ;;
esac
for engine in $engines; do
  dir="$root/$arch/$engine"
  mkdir -p "$dir"
  for profile in control $profiles; do
    unset AS_SIMD_ALIGNMENT_ANCHOR AS_SIMD_ALIGN_IN_PLACE AS_SIMD_ALIGN_LANE_MAPS AS_SIMD_ALIGN_BYTE_MAPS
    unset AS_SIMD_ALIGN_UNARY_OPS
    unset AS_SIMD_ALIGNMENT_WIDTH
    transform=./transform
    case "$profile" in
      control) width=0; if [ "$suite" = in-place ]; then width=4; fi ;;
      align8) width=8 ;;
      align4) width=4 ;;
      store4|load4) width=4; export AS_SIMD_ALIGNMENT_ANCHOR="${profile%4}" ;;
      place4) width=4; export AS_SIMD_ALIGN_IN_PLACE=1 ;;
    esac
    if [ "$suite" = selected ]; then
      if [ "$profile" = control ]; then transform="./$prior/transform"; fi
    elif [ "$suite" = unary ]; then
      if [ "$profile" = control ]; then export AS_SIMD_ALIGN_UNARY_OPS=0; fi
    elif [ "$suite" = width ]; then
      if [ "$profile" != control ]; then
        export AS_SIMD_ALIGNMENT_WIDTH="${profile#align}" AS_SIMD_ALIGN_IN_PLACE=1
      fi
    elif [ "$suite" != byte ]; then
      export AS_SIMD_ALIGN_LANE_MAPS="$width"
    else
      unset AS_SIMD_ALIGN_LANE_MAPS
      export AS_SIMD_ALIGN_BYTE_MAPS="$width"
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --transform "$transform" \
      -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  done
  set -- "$dir/control.wasm"
  for profile in $profiles; do
    expected="$kernels"
    if { [ "$suite" = selected ] || [ "$suite" = width ]; } && [ "$engine" = wago ]; then expected=6; fi
    test "$(rg -c 'loop \$.*as-simd-aligned-group$' "$dir/$profile.wat")" -eq "$expected"
    set -- "$@" "$dir/$profile.wasm"
  done
  if [ "$suite" = in-place ]; then
    test "$(rg -c 'loop \$.*as-simd-aligned-prefix$' "$dir/place4.wat")" -eq "$kernels"
  fi
  runner=node
  if [ "$suite" = unary ] && [ "$engine" = jsc ]; then runner=bun; fi
  "$runner" corpora/stream-order/traps.mjs --large-groups "$@"
done
