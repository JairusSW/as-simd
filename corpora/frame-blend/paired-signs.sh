#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in plain control hand narrow shuffle mixed; do
    src=corpora/frame-blend/paired-signs.ts
    packing=0
    signs=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) src=corpora/frame-blend/paired-signs-hand.ts; set -- ;;
      narrow|shuffle|mixed) packing=$profile; signs=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PACK_SIGN_MASKS="$packing" \
      AS_SIMD_SIGNED_SIGN_MASKS="$signs" node_modules/.bin/asc "$src" --config none --enable simd \
      --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    wasm-tools validate "$dir/$profile.wasm"
  done
  for candidate in narrow shuffle mixed; do
    if cmp -s "$dir/$candidate.wasm" "$dir/control.wasm"; then
      echo "The $candidate schedule made no change for $arch/$engine." >&2
      exit 1
    fi
  done
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" \
    "$dir/narrow.wasm" "$dir/shuffle.wasm" "$dir/mixed.wasm"
done
if [ "${AS_SIMD_PAIRED_SIGNS_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
fi
