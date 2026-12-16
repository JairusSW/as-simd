#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in plain control hand shift mul; do
    setting=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) set -- --use AS_SIMD_MINIFLOAT_GRID=1 ;;
      shift|mul) setting=$profile ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MINIFLOAT_GRID="$setting" \
      node_modules/.bin/asc corpora/float-formats/bench-round-grid.ts --config none --enable simd \
      --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
  done
  for candidate in shift mul; do
    if cmp -s "$dir/control.wasm" "$dir/$candidate.wasm"; then
      echo "The $candidate grid made no change for $arch/$engine." >&2
      exit 1
    fi
  done
done
if [ "${AS_SIMD_ROUND_GRID_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
fi
