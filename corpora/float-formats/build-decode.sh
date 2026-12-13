#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
base=c691d5ce
out=build/float-formats
previous="$out/previous"
mkdir -p "$previous/corpora/float-formats" "$out/decode"
git archive "$base" assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench.ts corpora/float-formats/bench-decode.ts "$previous/corpora/float-formats/"
node_modules/.bin/asc "$previous/corpora/float-formats/bench-decode.ts" --config none --disable simd -O3 \
  --exportRuntime -o "$out/decode/prior.wasm"
node_modules/.bin/asc corpora/float-formats/bench-decode.ts --config none --disable simd -O3 \
  --exportRuntime -o "$out/decode/swar.wasm"
wasm-tools validate --features all,-simd,-relaxed-simd "$out/decode/swar.wasm"
