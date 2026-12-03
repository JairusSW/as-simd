#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/flac
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
export AS_SIMD_INLINE_WORDS=0
AS_SIMD_CRC_FOLD=1 node_modules/.bin/asc corpora/flac/recurrence.ts --config none -O3 --disable simd --transform ./transform -o "$out/recurrence-swar.wasm" -t "$out/recurrence-swar.wat"
node_modules/.bin/asc corpora/flac/recurrence.ts --config none -O3 --disable simd -o "$out/recurrence-baseline.wasm"
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/recurrence.ts --config none -O3 --disable simd --transform ./transform -o "$out/recurrence-swar-default.wasm"
cmp "$out/recurrence-swar.wasm" "$out/recurrence-swar-default.wasm"
node corpora/flac/check-rule.mjs swar
# Build the original encoder unchanged with SIMD disabled. Its SIMD calls
# use the normal as-simd fallback, and the CRC loop uses only GP operations.
AS_SIMD_REUSE_BITWISE=0 AS_SIMD_WORD_REDUCTIONS=0 AS_SIMD_WORD_SHUFFLES=0 AS_SIMD_CRC_FOLD=1 node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/swar.wasm" -t "$out/swar.wat"
node corpora/flac/run.mjs "$out/swar.wasm" "$out/fallback.wasm" corpora/flac/tone.wav --verify
node --input-type=module -e 'import assert from "node:assert/strict"; import {readFileSync} from "node:fs"; import b from "assemblyscript/binaryen"; for(const name of ["swar","recurrence-swar"]) { const m=b.readBinary(readFileSync(process.argv[1]+"/"+name+".wasm")); m.setFeatures(b.Features.All & ~(b.Features.SIMD128|b.Features.RelaxedSIMD)); assert.ok(m.validate()); m.dispose(); }' "$out"
for mode in plain auto hand; do
  hand=0; set --
  case $mode in auto) set -- --transform ./transform ;; hand) hand=1 ;; esac
  AS_SIMD_CRC_FOLD=1 node_modules/.bin/asc corpora/flac/scalar-stream.ts --config none -O3 --disable simd --use HAND=$hand "$@" -o "$out/stream-$mode.wasm"
done
AS_SIMD_REUSE_BITWISE=0 AS_SIMD_WORD_REDUCTIONS=0 AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/permute.wasm"
node corpora/flac/run.mjs "$out/permute.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
AS_SIMD_REUSE_BITWISE=0 AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/packed.wasm"
node corpora/flac/run.mjs "$out/packed.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/reused.wasm"
node corpora/flac/run.mjs "$out/reused.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
export AS_SIMD_INLINE_WORDS=1
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/inlined.wasm"
node corpora/flac/run.mjs "$out/inlined.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
unset AS_SIMD_INLINE_WORDS
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/current-scalar.wasm"
cmp "$out/current-scalar.wasm" "$out/reused.wasm"
# These standard generic intrinsics should select exactly the same word kernels.
sed -e 's/i8x16\.shuffle(/v128.shuffle<u8>(/g' -e 's/i16x8\.extract_lane_u(/v128.extract_lane<u16>(/g' corpora/flac/encode.ts > "$out/generic-api.ts"
AS_SIMD_TARGET=x64 node_modules/.bin/asc "$out/generic-api.ts" --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/generic-api.wasm"
cmp "$out/current-scalar.wasm" "$out/generic-api.wasm"
