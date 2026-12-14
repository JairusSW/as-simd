#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:?engine profile}
dir="build/corpora/broadcast-shift/$arch/$engine"
mkdir -p "$dir"
for mode in native polyfill unfused fused automatic; do
  optimize=1
  shifted=0
  set -- --disable simd --transform ./transform
  case "$mode" in
    native) set -- --enable simd ;;
    polyfill) optimize=0 ;;
    fused) shifted=1 ;;
  esac
  if [ "$mode" = automatic ]; then
    unset AS_SIMD_WORD_BROADCAST_SHIFT
  else
    export AS_SIMD_WORD_BROADCAST_SHIFT="$shifted"
  fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
    AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_BROADCAST_MULTIPLY=residual \
    node_modules/.bin/asc corpora/broadcast-multiply/shift.ts --config none -O3 \
      --exportRuntime "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
  if [ "$mode" != native ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$mode.wasm"
  fi
done
case "$arch/$engine" in
  arm64/v8|arm64/jsc|arm64/wago) cmp "$dir/automatic.wasm" "$dir/fused.wasm" ;;
  *) cmp "$dir/automatic.wasm" "$dir/unfused.wasm" ;;
esac
node corpora/check.mjs "$dir/native.wasm" "$dir/polyfill.wasm" "$dir/unfused.wasm" "$dir/fused.wasm"
node corpora/stream-order/traps.mjs "$dir/native.wasm" "$dir/unfused.wasm" "$dir/fused.wasm"
