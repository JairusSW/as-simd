#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
bias=0
suite=constant-halfword-dots
oracle=
if [ "${AS_SIMD_HALFWORD_SUITE:-0}" = bias ]; then
  bias=1
  suite=biased-halfword-dots
  oracle=--bias
fi
root="build/$suite/$arch"
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="$root/$engine"
  mkdir -p "$out"
  for profile in plain control auto hand; do
    fixture=corpora/dot/halfword.ts
    enabled=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      auto) enabled=1 ;;
      hand) fixture=corpora/dot/halfword-hand.ts; set -- --disable simd ;;
    esac
    dot=$enabled
    if [ "$bias" = 1 ]; then dot=1; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HALFWORD_DOT="$dot" \
      AS_SIMD_WORD_HALFWORD_DOT_BIAS="$enabled" "$asc" "$fixture" --config none -O3 --exportRuntime \
      --use "HALFWORD_BIAS=$bias" "$@" -o "$out/$profile.wasm"
  done
  if cmp -s "$out/control.wasm" "$out/auto.wasm"; then
    echo "Expected a packed halfword dot rewrite on $arch/$engine" >&2
    exit 1
  fi
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_WORD_HALFWORD_DOT AS_SIMD_WORD_HALFWORD_DOT_BIAS
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 "$asc" \
        corpora/dot/halfword.ts --config none -O3 --disable simd --exportRuntime \
        --use "HALFWORD_BIAS=$bias" --transform ./transform -o "$out/shipping.wasm"
    )
    cmp "$out/auto.wasm" "$out/shipping.wasm"
  fi
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
  node corpora/dot/check-halfword.mjs ${oracle:+"$oracle"} "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
done
for profile in 0 1; do
  dot=$profile
  if [ "$bias" = 1 ]; then dot=1; fi
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HALFWORD_DOT="$dot" AS_SIMD_WORD_HALFWORD_DOT_BIAS="$profile" \
    "$asc" corpora/dot/halfword-live.ts --config none --disable simd --transform ./transform \
    --use "HALFWORD_BIAS=$bias" -O3 --exportRuntime -o "$root/live-$profile.wasm"
done
node corpora/dot/check-constant-live.mjs "$root/live-0.wasm" "$root/live-1.wasm"
