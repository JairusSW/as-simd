#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
node corpora/morphology-stages/check-mask-rule.mjs
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in plain control hand bits packed; do
    mask=0
    src=corpora/morphology-stages/masks.ts
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) src=corpora/morphology-stages/masks-hand.ts; set -- ;;
      bits|packed) mask=$profile ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_STENCIL_MASKS="$mask" \
      node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    wasm-tools validate "$dir/$profile.wasm"
  done
  for profile in bits packed; do
    if cmp -s "$dir/control.wasm" "$dir/$profile.wasm"; then
      echo "The $profile stencil schedule made no change for $arch/$engine." >&2
      exit 1
    fi
  done
  node corpora/morphology-stages/check-mask.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" \
    "$dir/bits.wasm" "$dir/packed.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/bits.wasm" "$dir/packed.wasm"
done
if [ "${AS_SIMD_STENCIL_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
fi
