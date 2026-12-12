#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
bias=0
suite=constant-halfword-dots
fixture=halfword
sourceDir=corpora/dot
oracle=
shifted=0
case "${AS_SIMD_HALFWORD_SUITE:-0}" in
  bias) bias=1; suite=biased-halfword-dots; oracle=--bias ;;
  narrow) bias=1; suite=narrow-words; fixture=narrow ;;
  narrow-shifts) bias=1; suite=shifted-narrow-words; fixture=narrow; shifted=1 ;;
  q15) suite=q15-words; fixture=word; sourceDir=corpora/q15 ;;
  q15-stereo) suite=q15-stereo; fixture=stereo-word; sourceDir=corpora/q15 ;;
  widened-words) suite=widened-words; fixture=packed; sourceDir=corpora/widened-arithmetic ;;
esac
root="build/$suite/$arch"
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="$root/$engine"
  mkdir -p "$out"
  for profile in plain control auto hand; do
    source="$sourceDir/$fixture.ts"
    enabled=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      auto) enabled=1 ;;
      hand) source="$sourceDir/$fixture-hand.ts"; set -- --disable simd ;;
    esac
    dot=$enabled
    if [ "$bias" = 1 ]; then dot=1; fi
    dotBias=$enabled
    if [ "$fixture" = narrow ]; then dotBias=1; fi
    narrow=$enabled
    if [ "$shifted" = 1 ] && [ "$enabled" = 1 ]; then narrow=shifts; fi
    AS_SIMD_WORD_PAIRWISE_SUMS="$enabled" \
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HALFWORD_DOT="$dot" \
      AS_SIMD_WORD_HALFWORD_DOT_BIAS="$dotBias" AS_SIMD_WORD_NARROW32="$narrow" AS_SIMD_WORD_Q15_CONSTANT="$enabled" \
      "$asc" "$source" --config none -O3 --exportRuntime \
      --use "HALFWORD_BIAS=$bias" --use "NARROW_SHIFTS=$shifted" "$@" -o "$out/$profile.wasm"
  done
  if cmp -s "$out/control.wasm" "$out/auto.wasm"; then
    echo "Expected a packed arithmetic rewrite on $arch/$engine" >&2
    exit 1
  fi
  if [ "$arch" = arm64 ] && { [ "$fixture" = halfword ] || [ "$shifted" = 1 ] ||
      [ "$sourceDir" = corpora/q15 ] || [ "$suite" = widened-words ]; }; then
    (
      unset AS_SIMD_WORD_HALFWORD_DOT AS_SIMD_WORD_HALFWORD_DOT_BIAS AS_SIMD_WORD_NARROW32 AS_SIMD_WORD_Q15_CONSTANT
      unset AS_SIMD_WORD_PAIRWISE_SUMS
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 "$asc" \
        "$sourceDir/$fixture.ts" --config none -O3 --disable simd --exportRuntime \
        --use "HALFWORD_BIAS=$bias" --use "NARROW_SHIFTS=$shifted" --transform ./transform -o "$out/shipping.wasm"
    )
    cmp "$out/auto.wasm" "$out/shipping.wasm"
  fi
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
  node "$sourceDir/check-$fixture.mjs" ${oracle:+"$oracle"} "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
done
for profile in 0 1; do
  dot=$profile
  if [ "$bias" = 1 ]; then dot=1; fi
  dotBias=$profile
  if [ "$fixture" = narrow ]; then dotBias=1; fi
  narrow=$profile
  if [ "$shifted" = 1 ] && [ "$profile" = 1 ]; then narrow=shifts; fi
  AS_SIMD_WORD_PAIRWISE_SUMS="$profile" \
    AS_SIMD_TARGET="$arch" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HALFWORD_DOT="$dot" AS_SIMD_WORD_HALFWORD_DOT_BIAS="$dotBias" \
    AS_SIMD_WORD_NARROW32="$narrow" AS_SIMD_WORD_Q15_CONSTANT="$profile" \
    "$asc" "$sourceDir/$fixture-live.ts" --config none --disable simd --transform ./transform \
    --use "HALFWORD_BIAS=$bias" -O3 --exportRuntime -o "$root/live-$profile.wasm"
done
node corpora/dot/check-constant-live.mjs "$root/live-0.wasm" "$root/live-1.wasm"
