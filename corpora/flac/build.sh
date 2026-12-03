#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/flac
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
export AS_SIMD_CRC_FOLD=0 AS_SIMD_WORD_SHUFFLES=0 AS_SIMD_WORD_REDUCTIONS=0 AS_SIMD_REUSE_BITWISE=0
for mode in plain off auto hand direct fallback; do
  hand=0; bits=1; set -- --enable simd
  case $mode in auto) set -- "$@" --transform ./transform ;; off) bits=0; set -- "$@" --transform ./transform ;;
    hand) hand=1 ;; direct) hand=1; set -- "$@" --transform ./transform ;;
    fallback) set -- --disable simd --transform ./transform --exportRuntime ;; esac
  AS_SIMD_BITWISE_REDUCTIONS=$bits node_modules/.bin/asc corpora/flac/encode.ts --config none -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm"
done
for mode in plain off hand direct fallback; do
  node corpora/flac/run.mjs "$out/$mode.wasm" "$out/auto.wasm" corpora/flac/tone.wav --verify
done

# Substitute the handwritten checksum while keeping the rest of the encoder identical.
cp corpora/flac/crc-slice.ts "$out/crc-slice.ts"
{ echo 'import { slicedChecksum } from "./crc-slice";'; sed 's/bswap<u16>(frameChecksum(frame, end))/bswap<u16>(slicedChecksum(frame, end))/' corpora/flac/encode.ts; } > "$out/sliced.ts"
for size in 4 8; do
  node_modules/.bin/asc "$out/sliced.ts" --config none --enable simd -O3 --transform ./transform --use HAND=0 --use SLICES=$size -o "$out/slice-$size.wasm"
  node corpora/flac/run.mjs "$out/slice-$size.wasm" "$out/auto.wasm" corpora/flac/tone.wav --verify
done
cp corpora/flac/crc-fold.ts "$out/crc-fold.ts"
{ echo 'import { foldedChecksum } from "./crc-fold";'; sed 's/bswap<u16>(frameChecksum(frame, end))/bswap<u16>(foldedChecksum(frame, end))/' corpora/flac/encode.ts; } > "$out/folded.ts"
node_modules/.bin/asc "$out/folded.ts" --config none --enable simd -O3 --transform ./transform --use HAND=0 -o "$out/fold.wasm"
node corpora/flac/run.mjs "$out/fold.wasm" "$out/auto.wasm" corpora/flac/tone.wav --verify
AS_SIMD_CRC_FOLD=1 AS_SIMD_CRC_STRIPES=0 node_modules/.bin/asc corpora/flac/encode.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/rule.wasm"
node corpora/flac/run.mjs "$out/rule.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
for mode in plain rule; do
  set --
  if [ "$mode" = rule ]; then set -- --transform ./transform; fi
  AS_SIMD_CRC_FOLD=1 AS_SIMD_CRC_STRIPES=0 node_modules/.bin/asc corpora/flac/recurrence.ts --config none -O3 --enable simd "$@" -o "$out/recurrence-$mode.wasm" -t "$out/recurrence-$mode.wat"
done
node corpora/flac/check-rule.mjs
unset AS_SIMD_CRC_FOLD
AS_SIMD_CRC_STRIPES=0 AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/flac/encode.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/x64.wasm"
cmp "$out/x64.wasm" "$out/rule.wasm"
AS_SIMD_CRC_FOLD=1 AS_SIMD_CRC_STRIPES=0 node_modules/.bin/asc corpora/flac/recurrence.ts --config none -O3 --enable simd --enable threads --sharedMemory --maximumMemory 4 --transform ./transform -t "$out/shared.wat" -o "$out/shared.wasm"
node --input-type=module -e 'import assert from "node:assert/strict"; import {readFileSync} from "node:fs"; assert.doesNotMatch(readFileSync(process.argv[1],"utf8"), /i64\.popcnt/);' "$out/shared.wat"
