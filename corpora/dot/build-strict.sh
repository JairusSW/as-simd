#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="build/strict-byte-dots/$arch/$engine"
  mkdir -p "$out"
  for profile in plain hand relaxed pack shuffle auto; do
    mode=$profile
    set -- --use AS_SIMD_HAND_BYTE_DOT=1 --transform ./transform
    case "$profile" in
      plain) set --; mode=0 ;;
      hand) set -- --use AS_SIMD_HAND_BYTE_DOT=1; mode=0 ;;
      relaxed) mode=0 ;;
      auto) mode= ;;
    esac
    (
      unset AS_SIMD_BYTE_DOT AS_SIMD_ADLER_BYTE_DOT AS_SIMD_STRICT_BYTE_DOTS
      if [ -n "$mode" ]; then export AS_SIMD_STRICT_BYTE_DOTS="$mode"; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/dot/bytes.ts --config none --enable simd --enable relaxed-simd -O3 \
        --exportRuntime "$@" -o "$out/dot-$profile.wasm"
    )
  done
  chosen=relaxed
  if [ "$arch-$engine" = x64-wago ]; then chosen=pack; fi
  cmp "$out/dot-auto.wasm" "$out/dot-$chosen.wasm"
  for profile in pack shuffle; do
    wasm-tools validate --features all,-relaxed-simd "$out/dot-$profile.wasm"
  done
  node corpora/dot/check-bytes.mjs "$out/dot-plain.wasm" "$out/dot-hand.wasm" \
    "$out/dot-relaxed.wasm" "$out/dot-pack.wasm" "$out/dot-shuffle.wasm" "$out/dot-auto.wasm"
  node corpora/stream-order/traps.mjs "$out/dot-plain.wasm" "$out/dot-hand.wasm" \
    "$out/dot-relaxed.wasm" "$out/dot-pack.wasm" "$out/dot-shuffle.wasm" "$out/dot-auto.wasm"
done

out="build/strict-byte-dots/$arch"
for mode in 0 pack shuffle guard; do
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago AS_SIMD_STRICT_BYTE_DOTS="$mode" \
    "$asc" corpora/dot/strict-effects.ts --config none --enable simd --enable relaxed-simd \
    --initialMemory 1 -O3 --transform ./transform -o "$out/effects-$mode.wasm" -t "$out/effects-$mode.wat"
done
for mode in pack shuffle; do
  test "$(rg -c 'relaxed_dot' "$out/effects-$mode.wat")" -eq 1
  rg -q 'i16x8.relaxed_dot' "$out/effects-$mode.wat"
done
node corpora/dot/check-strict-effects.mjs "$out/effects-0.wasm" "$out/effects-pack.wasm" "$out/effects-shuffle.wasm"
node corpora/dot/check-strict-effects.mjs "$out/effects-0.wasm" "$out/effects-guard.wasm"
