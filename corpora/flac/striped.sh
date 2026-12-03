#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/flac
cp corpora/flac/crc-striped.ts "$out/crc-striped.ts"
{ echo 'import { stripedChecksum } from "./crc-striped";'; sed 's/bswap<u16>(frameChecksum(frame, end))/bswap<u16>(stripedChecksum(frame, end))/' corpora/flac/encode.ts; } > "$out/striped.ts"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for gp in 0 1 2; do
  AS_SIMD_CRC_FOLD=0 node_modules/.bin/asc "$out/striped.ts" --config none --enable simd -O3 --transform ./transform --use HAND=0 --use GP=$gp -o "$out/striped-$gp.wasm"
  node corpora/flac/run.mjs "$out/striped-$gp.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
done
for entry in encode recurrence; do
  name=parallel
  if [ "$entry" = recurrence ]; then name=recurrence-parallel; fi
  AS_SIMD_CRC_FOLD=1 AS_SIMD_CRC_STRIPES=1 node_modules/.bin/asc "corpora/flac/$entry.ts" --config none --enable simd -O3 --transform ./transform --use HAND=0 -o "$out/$name.wasm" -t "$out/$name.wat"
done
node corpora/flac/check-rule.mjs parallel
node corpora/flac/run.mjs "$out/parallel.wasm" "$out/plain.wasm" corpora/flac/tone.wav --verify
for target in portable arm64 x64; do
  (
    unset AS_SIMD_TARGET
    if [ "$target" != portable ]; then export AS_SIMD_TARGET="$target"; fi
    node_modules/.bin/asc corpora/flac/encode.ts --config none --enable simd -O3 --transform ./transform --use HAND=0 -o "$out/default-$target.wasm"
  )
  cmp "$out/default-$target.wasm" "$out/parallel.wasm"
done
