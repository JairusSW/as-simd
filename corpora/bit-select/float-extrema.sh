#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?verify, build or measure}
arch=${2:?arm64 or x64}
out="build/float-extrema/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  verify|build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        enabled=1
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          control) enabled=0 ;;
          hand) hand=1; set -- ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_LANE_CLAMP="$enabled" \
          AS_SIMD_MASKED_EXTREMA="$enabled" node_modules/.bin/asc corpora/bit-select/float-extrema.ts \
          --config none --enable simd --disable relaxed-simd -O3 --exportRuntime --use "HAND=$hand" \
          "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      rg -q 'f32x4\.pmin' "$dir/auto.wat"
      rg -q 'f64x2\.pmax' "$dir/auto.wat"
      if rg -q 'f(32x4|64x2)\.(lt|gt)\b' "$dir/auto.wat"; then
        echo "A float comparison escaped extrema folding in $arch/$engine" >&2
        exit 1
      fi
      node corpora/bit-select/check-float-extrema.mjs "$out/input.bin" "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" float-extrema "$revision" auto
    done
    ;;
  *) exit 2 ;;
esac
