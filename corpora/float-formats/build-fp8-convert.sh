#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
profile_set=${1:-fp8-convert}
previous="$out/fp8-convert-previous"
mkdir -p "$out/$profile_set"
case "$profile_set" in
  fp8-convert|fp8-convert-simd|fp8-convert-swar) ;;
  *) exit 2 ;;
esac
mkdir -p "$previous/corpora/float-formats"
git archive 3bbfd097 assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-fp8-convert.ts "$previous/corpora/float-formats/"
for profile in prior packed; do
  simd=--disable
  entry=corpora/float-formats/bench-fp8-convert.ts
  case "$profile_set" in
    fp8-convert) if [ "$profile" = packed ]; then simd=--enable; fi ;;
    fp8-convert-simd) simd=--enable ;;
  esac
  if [ "$profile_set" = fp8-convert ] || [ "$profile" = prior ]; then entry="$previous/$entry"; fi
  node_modules/.bin/asc "$entry" --config none "$simd" simd -O3 \
    --exportRuntime -o "$out/$profile_set/$profile.wasm"
  if [ "$simd" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile_set/$profile.wasm"
  fi
done
node corpora/float-formats/input.mjs "$out/fp8-convert-input.bin" fp8-convert
