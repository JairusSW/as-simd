#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
mode=${3:-both-simd}
profiles="plain control hand bits packed"
if [ "$mode" = mixed ]; then profiles="$profiles mixed"; fi
if [ "$mode" = rolling ]; then profiles="plain default hand roll1 roll4"; fi
if [ "$mode" = packing ]; then profiles="plain default hand packed-roll"; fi
if [ "$mode" = rows ]; then profiles="plain default hand rows rows-chain"; fi
if [ "$mode" = rows-index ]; then profiles="plain default hand rows-index"; fi
node corpora/morphology-stages/check-mask-rule.mjs
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in $profiles; do
    mask=0
    roll=0
    src=corpora/morphology-stages/masks.ts
    if [ "$mode" = rows ] || [ "$mode" = rows-index ]; then src=corpora/morphology-stages/masks-rows.ts; fi
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand)
        src=corpora/morphology-stages/masks-hand.ts
        if [ "$mode" = rolling ]; then src=corpora/morphology-stages/masks-roll-hand.ts; fi
        if [ "$mode" = packing ]; then src=corpora/morphology-stages/masks-packed-roll-hand.ts; fi
        if [ "$mode" = rows ] || [ "$mode" = rows-index ]; then src=corpora/morphology-stages/masks-rows-hand.ts; fi
        set -- ;;
      bits|packed|mixed) mask=$profile ;;
      roll1|roll4) roll=${profile#roll} ;;
      packed-roll) roll=packed ;;
      rows|rows-chain|rows-index) roll=$profile ;;
    esac
    case "$mode" in
      rolling|packing|rows|rows-index) unset AS_SIMD_STENCIL_MASKS ;;
      *) export AS_SIMD_STENCIL_MASKS="$mask" ;;
    esac
    # Rebuild the measured control even after the packed profile ships.
    if [ "$mode/$profile/$arch" = packing/default/arm64 ]; then roll=4; fi
    if [ "$mode/$profile" = rows-index/default ]; then roll=rows; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_STENCIL_ROLL="$roll" \
      node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    wasm-tools validate "$dir/$profile.wasm"
  done
  set --
  for profile in $profiles; do
    baseline=control
    case "$mode" in rolling|packing|rows|rows-index) baseline=default ;; esac
    if [ "$profile" != "$baseline" ] && [ "$profile" != plain ] && [ "$profile" != hand ] &&
        cmp -s "$dir/$baseline.wasm" "$dir/$profile.wasm"; then
      echo "The $profile stencil schedule made no change for $arch/$engine." >&2
      exit 1
    fi
    set -- "$@" "$dir/$profile.wasm"
  done
  if [ "$mode" = rows ] || [ "$mode" = rows-index ]; then
    node corpora/morphology-stages/check-mask-rows.mjs "$@"
  else
    node corpora/morphology-stages/check-mask.mjs "$@"
    node corpora/stream-order/traps.mjs "$@"
  fi
done
if [ "${AS_SIMD_STENCIL_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
fi
