#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-x64}
out=build/corpora/word-helpers
for suite in word-helpers word-helpers-packed; do
  dir="$out/$suite"
  mkdir -p "$dir"
  if [ "$suite" = word-helpers ]; then
    source=corpora/alu-mix/automatic.ts
    hand=corpora/alu-mix/index.ts
  else
    source=corpora/alu-mix/automatic-packed.ts
    hand=corpora/alu-mix/packed.ts
  fi
  asc=node_modules/.bin/asc
  "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$dir/plain.wasm"
  "$asc" "$hand" --config none --enable simd --exportRuntime -O3 \
    --use AS_SIMD_GP_BLOCKS=4 -o "$dir/hand.wasm"
  for opt in 0 1; do
    AS_SIMD_TARGET="$arch" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HELPERS="$opt" \
      "$asc" "$source" --config none --disable simd --exportRuntime -O3 \
      --transform ./transform -o "$dir/swar-$opt.wasm"
  done
  node corpora/check.mjs "$dir/plain.wasm" "$dir/swar-0.wasm" "$dir/swar-1.wasm" "$dir/hand.wasm"
done
