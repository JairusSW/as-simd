#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
mode=${3:-both-simd}
profiles="plain control hand bits packed"
if [ "$mode" = mixed ]; then profiles="$profiles mixed"; fi
node corpora/morphology-stages/check-mask-rule.mjs
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in $profiles; do
    mask=0
    src=corpora/morphology-stages/masks.ts
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) src=corpora/morphology-stages/masks-hand.ts; set -- ;;
      bits|packed|mixed) mask=$profile ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_STENCIL_MASKS="$mask" \
      node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    wasm-tools validate "$dir/$profile.wasm"
  done
  set --
  for profile in $profiles; do
    if [ "$profile" != control ] && [ "$profile" != plain ] && [ "$profile" != hand ] &&
        cmp -s "$dir/control.wasm" "$dir/$profile.wasm"; then
      echo "The $profile stencil schedule made no change for $arch/$engine." >&2
      exit 1
    fi
    set -- "$@" "$dir/$profile.wasm"
  done
  node corpora/morphology-stages/check-mask.mjs "$@"
  node corpora/stream-order/traps.mjs "$@"
done
if [ "${AS_SIMD_STENCIL_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
fi
