#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
base=a184ba6f
out=build/float-formats
if [ "${1:-}" = lookup ]; then
  previous="$out/lookup-previous"
  mkdir -p "$previous/corpora/float-formats" "$out/lookup"
  git archive cdafac45 assembly/float | tar -xf - -C "$previous"
  cp corpora/float-formats/bench-convert.ts corpora/float-formats/bench-lookup.ts "$previous/corpora/float-formats/"
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-lookup.ts" --config none --disable simd -O3 \
      --exportRuntime -o "$out/lookup/$profile.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/lookup/$profile.wasm"
  done
  node corpora/float-formats/input.mjs "$out/convert-input.bin" convert
  exit
fi
previous="$out/convert-previous"
mkdir -p "$previous/corpora/float-formats" "$out/convert" "$out/convert-swar"
git archive "$base" assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-convert.ts "$previous/corpora/float-formats/"
for mode in convert convert-swar; do
  feature=--enable
  if [ "$mode" = convert-swar ]; then feature=--disable; fi
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-convert.ts" --config none "$feature" simd -O3 \
      --exportRuntime -o "$out/$mode/$profile.wasm" -t "$out/$mode/$profile.wat"
    if [ "$mode" = convert-swar ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode/$profile.wasm"
    fi
  done
done
node corpora/float-formats/input.mjs "$out/convert-input.bin" convert
