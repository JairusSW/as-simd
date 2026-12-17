#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
candidates="shift mul"
if [ "${AS_SIMD_CAPPED_GRID:-0}" = 1 ]; then candidates="cap-bits cap-mul"; fi
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in plain control hand $candidates; do
    setting=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) set -- --use AS_SIMD_MINIFLOAT_GRID=1 ;;
      control) if [ "${AS_SIMD_CAPPED_GRID:-0}" = 1 ]; then unset setting; fi ;;
      shift|mul|cap-bits|cap-mul) setting=$profile ;;
    esac
    (
      if [ "$profile" = control ] && [ "${AS_SIMD_CAPPED_GRID:-0}" = 1 ]; then
        export AS_SIMD_CAPPED_BUFFER_GRID=0
      fi
      if [ "${setting+x}" ]; then export AS_SIMD_MINIFLOAT_GRID="$setting"; else unset AS_SIMD_MINIFLOAT_GRID; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/float-formats/bench-round-grid.ts --config none --enable simd \
        --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    )
    wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
  done
  if [ "${AS_SIMD_CAPPED_GRID:-0}" = 1 ] && [ "$arch" = x64 ]; then
    (
      unset AS_SIMD_CAPPED_BUFFER_GRID AS_SIMD_MINIFLOAT_GRID
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        corpora/float-formats/bench-round-grid.ts --config none --enable simd --exportRuntime -O3 \
        --transform ./transform -o "$dir/default.wasm"
    )
  fi

  for candidate in $candidates; do
    if cmp -s "$dir/control.wasm" "$dir/$candidate.wasm"; then
      echo "The $candidate grid made no change for $arch/$engine." >&2
      exit 1
    fi
  done
done
if [ "${AS_SIMD_CAPPED_GRID:-0}" = 1 ] && [ "$arch" = x64 ]; then
  node corpora/float-formats/check-capped-grid.mjs "$out"
fi

if [ "${AS_SIMD_ROUND_GRID_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
fi
