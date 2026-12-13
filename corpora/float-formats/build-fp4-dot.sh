#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
previous="$out/fp4-dot-previous"
mkdir -p "$previous/corpora/float-formats" "$out/fp4-dot" "$out/fp4-dot-simd"
mkdir -p "$out/fp4-dot-relaxed"
git archive 17a894ae assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench.ts corpora/float-formats/bench-mx.ts corpora/float-formats/bench-fp4-dot.ts "$previous/corpora/float-formats/"
node_modules/.bin/asc "$previous/corpora/float-formats/bench-fp4-dot.ts" --config none --disable simd -O3 \
  --exportRuntime -o "$out/fp4-dot/prior.wasm"
node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --disable simd -O3 \
  --exportRuntime -o "$out/fp4-dot/packed.wasm"
node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --enable simd -O3 \
  --exportRuntime -o "$out/fp4-dot-simd/prior.wasm"
cp "$out/fp4-dot/packed.wasm" "$out/fp4-dot-simd/packed.wasm"
cp "$out/fp4-dot-simd/prior.wasm" "$out/fp4-dot-relaxed/prior.wasm"
node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --enable simd --enable relaxed-simd \
  --use AS_SIMD_FP4_RELAXED=1 -O3 --exportRuntime -o "$out/fp4-dot-relaxed/packed.wasm"
wasm-tools validate "$out/fp4-dot-relaxed/packed.wasm"
for profile in prior packed; do wasm-tools validate --features all,-simd,-relaxed-simd "$out/fp4-dot/$profile.wasm"; done
node corpora/float-formats/input.mjs "$out/fp4-dot-input.bin" fp4-dot
