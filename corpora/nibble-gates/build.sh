#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/nibble-gates
mkdir -p "$out"
export AS_SIMD_LOOP_CONSTANTS=1

compile() {
  source_file=$1
  output_file=$2
  shift 2
  node_modules/.bin/asc "$source_file" --config none --enable simd -O3 "$@" -o "$output_file"
}

for program in substitution present; do
  src=corpora/nibble-gates/$program.ts
  prefix=$out/
  if [ "$program" = present ]; then prefix=$out/cipher-; fi
  compile "$src" "${prefix}plain.wasm" --use HAND_LOOKUP=0
  compile "$src" "${prefix}hand.wasm" --use HAND_LOOKUP=1
  # Prior profiles isolate lookup synthesis from permutation fusion.
  (AS_SIMD_BYTE_SWAPS=0 AS_SIMD_TARGET= compile "$src" "${prefix}default.wasm" --use HAND_LOOKUP=0 --transform ./transform)
  (AS_SIMD_BYTE_SWAPS=0 AS_SIMD_TARGET=x64 compile "$src" "${prefix}x64.wasm" --use HAND_LOOKUP=0 --transform ./transform)
  (AS_SIMD_TARGET=arm64 compile "$src" "${prefix}byte.wasm" --use HAND_LOOKUP=0 --transform ./transform)
  node corpora/check.mjs "${prefix}plain.wasm" "${prefix}hand.wasm" "${prefix}default.wasm" "${prefix}x64.wasm" "${prefix}byte.wasm"
done

src=corpora/nibble-gates/present.ts
(AS_SIMD_TARGET= compile "$src" "$out/cipher-shuffle.wasm" --use HAND_LOOKUP=0 --transform ./transform)
compile "$src" "$out/cipher-hand-shuffle.wasm" --use HAND_LOOKUP=1 --use HAND_SHUFFLE=1
node corpora/check.mjs "$out/cipher-plain.wasm" "$out/cipher-shuffle.wasm" "$out/cipher-hand-shuffle.wasm"

(AS_SIMD_TARGET= compile corpora/alu-mix/automatic-packed.ts "$out/field.wasm" --transform ./transform)
node corpora/check.mjs "$out/field.wasm" build/corpora/alu-mix/packed-2.wasm

src=corpora/nibble-gates/swar.ts
compile "$src" "$out/swar-plain.wasm"
(AS_SIMD_TARGET=x64 compile "$src" "$out/swar-x64.wasm" --transform ./transform)
node corpora/check.mjs "$out/swar-plain.wasm" "$out/swar-x64.wasm"

src=corpora/nibble-gates/present80.ts
compile "$src" "$out/key-plain.wasm" --use HAND_LOOKUP=0
compile "$src" "$out/key-hand.wasm" --use HAND_LOOKUP=1 --use HAND_SHUFFLE=1
(AS_SIMD_TARGET= compile "$src" "$out/key-default.wasm" --use HAND_LOOKUP=0 --transform ./transform)
(AS_SIMD_TARGET=arm64 compile "$src" "$out/key-arm64.wasm" --use HAND_LOOKUP=0 --transform ./transform)
node corpora/check.mjs "$out/key-plain.wasm" "$out/key-hand.wasm" "$out/key-default.wasm" "$out/key-arm64.wasm"
node corpora/nibble-gates/check.mjs
