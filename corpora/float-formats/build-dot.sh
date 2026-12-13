#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
base=513921f0
out=build/float-formats
previous="$out/dot-previous"
mkdir -p "$previous/corpora/float-formats" "$out/dot" "$out/dot-swar"
git archive "$base" assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-dot.ts "$previous/corpora/float-formats/"
for mode in dot dot-swar; do
  feature=--enable
  if [ "$mode" = dot-swar ]; then feature=--disable; fi
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-dot.ts" --config none "$feature" simd -O3 \
      --exportRuntime -o "$out/$mode/$profile.wasm" -t "$out/$mode/$profile.wat"
    if [ "$mode" = dot-swar ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode/$profile.wasm"
    fi
  done
done
node corpora/float-formats/input.mjs "$out/dot-input.bin" dot
