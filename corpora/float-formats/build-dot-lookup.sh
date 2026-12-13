#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
base=b4bd7ad6
out=build/float-formats
previous="$out/dot-lookup-previous"
mkdir -p "$previous/corpora/float-formats"
git archive "$base" assembly/float | tar -xf - -C "$previous"
for mode in dot mx; do
  dir="$out/$mode-lookup"
  mkdir -p "$dir"
  cp "corpora/float-formats/bench-$mode.ts" "corpora/float-formats/bench-$mode-lookup.ts" "$previous/corpora/float-formats/"
  for profile in prior packed; do
    if [ "$profile" = prior ]; then source="$previous/"; else source=; fi
    node_modules/.bin/asc "${source}corpora/float-formats/bench-$mode-lookup.ts" --config none --disable simd -O3 \
      --exportRuntime -o "$dir/$profile.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
  done
  node corpora/float-formats/input.mjs "$out/$mode-input.bin" "$mode"
done
