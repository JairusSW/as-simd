#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
previous="$out/fp16-previous"
mkdir -p "$previous/corpora/float-formats"
git archive 6ba5fee1 assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-fp16.ts "$previous/corpora/float-formats/"
for mode in fp16-simd fp16-swar; do
  dir="$out/$mode"
  mkdir -p "$dir"
  simd=--enable
  if [ "$mode" = fp16-swar ]; then simd=--disable; fi
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-fp16.ts" --config none "$simd" simd -O3 \
      --exportRuntime -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    if [ "$mode" = fp16-swar ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    fi
  done
done
node corpora/float-formats/input.mjs "$out/fp16-input.bin" fp16
