#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
dir="$out/compact-dots"
previous="$out/compact-dots-previous"
mkdir -p "$dir" "$previous/corpora/float-formats"
git archive f9e54b93 assembly/float | tar -xf - -C "$previous"
cp corpora/float-formats/bench-compact-dots.ts corpora/float-formats/bench-dot.ts corpora/float-formats/bench-mx.ts \
  "$previous/corpora/float-formats/"
node_modules/.bin/asc "$previous/corpora/float-formats/bench-compact-dots.ts" --config none --enable simd -O3 \
  --exportRuntime -o "$dir/prior.wasm"
node_modules/.bin/asc corpora/float-formats/bench-compact-dots.ts --config none --enable simd -O3 \
  --exportRuntime --use AS_SIMD_COMPACT_PREPARED=0 -o "$dir/packed.wasm"
node corpora/float-formats/input.mjs "$out/compact-dots-input.bin" mx-decode
