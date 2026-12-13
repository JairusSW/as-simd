#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
root=${AS_SIMD_CONSTANT_DOT_MODULES:-build/constant-byte-dots}
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  for profile in plain native direct control hand auto; do
    fixture=corpora/dot/constant.ts
    arithmetic=1
    dot=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd --enable relaxed-simd ;;
      native) set -- --enable simd --enable relaxed-simd --transform ./transform ;;
      direct) arithmetic=0 ;;
      hand) fixture=corpora/dot/constant-hand.ts; set -- --disable simd ;;
      auto) dot=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC="$arithmetic" AS_SIMD_WORD_BYTE_DOT="$dot" \
      "$asc" "$fixture" --config none -O3 --exportRuntime "$@" -o "$out/dot-$profile.wasm" -t "$out/dot-$profile.wat"
  done
  if cmp -s "$out/dot-control.wasm" "$out/dot-auto.wasm"; then
    echo "Expected packed constant byte dot lowering on $arch/$engine" >&2
    exit 1
  fi
  (
    unset AS_SIMD_WORD_BYTE_DOT
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 \
      "$asc" corpora/dot/constant.ts --config none -O3 --exportRuntime --disable simd \
      --transform ./transform -o "$out/default.wasm"
  )
  cmp "$out/dot-auto.wasm" "$out/default.wasm"
  for profile in direct control hand auto; do
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/dot-$profile.wasm"
  done
  node corpora/dot/check-constant.mjs "$out"/dot-*.wasm
  node corpora/stream-order/traps.mjs "$out"/dot-*.wasm
done

live="$root/$arch/live"
mkdir -p "$live"
for dot in 0 1; do
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_BYTE_DOT="$dot" \
    "$asc" corpora/dot/constant-live.ts --config none --disable simd --transform ./transform \
    -O3 --exportRuntime -o "$live/dot-$dot.wasm"
done
if cmp -s "$live/dot-0.wasm" "$live/dot-1.wasm"; then
  echo "Expected packed constant byte dot lowering with live scratch on $arch" >&2
  exit 1
fi
node corpora/dot/check-constant-live.mjs "$live/dot-0.wasm" "$live/dot-1.wasm"
