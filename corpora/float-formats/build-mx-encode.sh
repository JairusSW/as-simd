#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
previous="$out/mx-encode-previous"
mkdir -p "$previous/corpora/float-formats"
git archive 64cea213 assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-mx-encode.ts "$previous/corpora/float-formats/"
for mode in simd swar; do
  dir="$out/mx-encode-$mode"
  mkdir -p "$dir"
  feature=--enable
  if [ "$mode" = swar ]; then feature=--disable; fi
  for profile in prior packed; do
    source=
    if [ "$profile" = prior ]; then source="$previous/"; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-mx-encode.ts" --config none "$feature" simd -O3 \
      --exportRuntime -o "$dir/$profile.wasm"
    if [ "$mode" = swar ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    fi
  done
done
node corpora/float-formats/input.mjs "$out/mx-encode-input.bin" mx-encode
