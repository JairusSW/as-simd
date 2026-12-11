#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Rebuild historical comparison modules with their original scheduling policy.
export AS_SIMD_LOOP_CONSTANTS=0
export AS_SIMD_WORD_CONSTRUCTORS=0 AS_SIMD_INLINE_WORDS=0
export AS_SIMD_WORD_BYTE_COUNTS=0
export AS_SIMD_WORD_SHUFFLES=0 AS_SIMD_WORD_REDUCTIONS=0 AS_SIMD_REUSE_BITWISE=0
out=build/corpora
mkdir -p "$out"
npm run build:transform
asc=node_modules/.bin/asc
src=corpora/applications/index.ts
"$asc" "$src" --config none --enable simd -O3 -o "$out/index-native.wasm"
"$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/index-swar.wasm"
AS_SIMD_REUSE_LOADS=0 "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/index-swar-boxed-loads.wasm"
AS_SIMD_WORD_EXPRESSIONS=0 "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/index-swar-unfused.wasm"
for target in portable arm64 x64; do
  AS_SIMD_TARGET="$target" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-$target.wasm"
done
node corpora/check.mjs "$out/index-native.wasm" "$out/index-arm64.wasm" "$out/index-x64.wasm" "$out/index-portable.wasm" "$out/index-swar.wasm" "$out/index-swar-unfused.wasm"
"$asc" corpora/json-scan/blocked.ts --config none --enable simd -O3 -o "$out/blocked-native.wasm"
"$asc" corpora/json-scan/hand.ts --config none --enable simd -O3 -o "$out/hand-native.wasm"
for variant in native bitmap; do
  "$asc" "corpora/mixed/$variant.ts" --config none --enable simd -O3 -o "$out/mixed-$variant.wasm"
done
for entry in ascii ascii-swar; do
  "$asc" "corpora/mixed/$entry.ts" --config none --enable simd -O3 -o "$out/$entry.wasm"
done
AS_SIMD_TARGET=x64 "$asc" corpora/mixed/ascii.ts --config none --enable simd -O3 --transform ./transform -o "$out/ascii-auto.wasm"
node corpora/check.mjs "$out/ascii.wasm" "$out/ascii-swar.wasm" "$out/ascii-auto.wasm"
"$asc" corpora/pixels/expand.ts --config none --enable simd -O3 -o "$out/pixels-native.wasm"
"$asc" corpora/pixels/hand.ts --config none --enable simd -O3 -o "$out/pixels-hand.wasm"
for target in arm64 x64; do
  AS_SIMD_TARGET="$target" "$asc" corpora/pixels/expand.ts --config none --enable simd -O3 --transform ./transform -o "$out/pixels-$target.wasm"
done
node corpora/check.mjs "$out/pixels-native.wasm" "$out/pixels-hand.wasm" "$out/pixels-arm64.wasm" "$out/pixels-x64.wasm"
for entry in expand hand; do
  "$asc" "corpora/dot/$entry.ts" --config none --enable simd -O3 -o "$out/dot-$entry.wasm"
done
for target in arm64 x64; do
  AS_SIMD_TARGET="$target" "$asc" corpora/dot/expand.ts --config none --enable simd -O3 --transform ./transform -o "$out/dot-$target.wasm"
done
node corpora/check.mjs "$out/dot-expand.wasm" "$out/dot-hand.wasm" "$out/dot-arm64.wasm" "$out/dot-x64.wasm"
"$asc" corpora/bitmap/index.ts --config none --enable simd --exportRuntime -O3 -o "$out/bitmap-native.wasm"
for mode in 0 1; do
  AS_SIMD_WORD_EXPRESSIONS="$mode" "$asc" corpora/bitmap/index.ts --config none --exportRuntime -O3 --transform ./transform -o "$out/bitmap-swar-$mode.wasm"
done
node corpora/check.mjs "$out/bitmap-native.wasm" "$out/bitmap-swar-0.wasm" "$out/bitmap-swar-1.wasm"
"$asc" corpora/bitmap/hand.ts --config none --exportRuntime -O3 -o "$out/bitmap-hand.wasm"
node corpora/check.mjs "$out/bitmap-hand.wasm" "$out/bitmap-swar-1.wasm"
for entry in plain hand; do
  "$asc" "corpora/utf-length/$entry.ts" --config none --enable simd -O3 -o "$out/bmp-$entry.wasm"
done
AS_SIMD_TARGET=x64 "$asc" corpora/utf-length/plain.ts --config none --enable simd -O3 --transform ./transform -o "$out/bmp-auto.wasm"
node corpora/check.mjs "$out/bmp-plain.wasm" "$out/bmp-hand.wasm" "$out/bmp-auto.wasm"
for variant in plain hand; do
  "$asc" "corpora/first-match/$variant.ts" --config none --enable simd -O3 -o "$out/first-match-$variant.wasm"
done
AS_SIMD_TARGET=x64 "$asc" corpora/first-match/plain.ts --config none --enable simd -O3 --transform ./transform -o "$out/first-match-x64.wasm"
node corpora/first-match/run.mjs "$out/first-match-plain.wasm" "$out/first-match-hand.wasm" "$out/first-match-x64.wasm" --verify
"$asc" corpora/hex/hand.ts --config none --enable simd -O3 -o "$out/hex-hand.wasm"
node corpora/mask-pairs/build.mjs
AS_SIMD_COMPLEMENT_MASKS=0 AS_SIMD_TARGET=x64 AS_SIMD_ROW_THRESHOLDS=0 "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-x64-no-rows.wasm"
node corpora/check.mjs "$out/hex-hand.wasm" "$out/index-native.wasm" "$out/index-x64.wasm"
node corpora/check.mjs "$out/mask-paired.wasm" "$out/mask-separate.wasm" "$out/index-native.wasm"
sh corpora/utf16-classes/build.sh
node corpora/byte-count/build.mjs
node corpora/byte-count/check.mjs
node corpora/shared-offset/build.mjs
node corpora/check.mjs "$out/shared-native.wasm" "$out/shared-offset.wasm" "$out/shared-cursors.wasm" "$out/index-native.wasm" "$out/index-x64.wasm"
for target in arm64 portable; do
  AS_SIMD_TARGET="$target" AS_SIMD_PREDICATE_LOOPS=1 "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/scheduled-$target.wasm"
done
AS_SIMD_COMPLEMENT_MASKS=0 AS_SIMD_TARGET=x64 AS_SIMD_COUNT_GROUPS=1 "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-x64-groups.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-x64-groups.wasm" "$out/scheduled-portable.wasm" "$out/scheduled-arm64.wasm"
sh corpora/generic-memory/build.sh
sh corpora/sparse-classes/build.sh
AS_SIMD_COMPLEMENT_MASKS=0 AS_SIMD_TARGET=x64 AS_SIMD_SPARSE_KEYS=aggressive "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-shift-aggressive.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-shift-aggressive.wasm"
AS_SIMD_TARGET=x64 AS_SIMD_COMPLEMENT_MASKS=0 "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-x64-pre-complement.wasm"
"$asc" corpora/handwritten/index.ts --config none --enable simd -O3 -o "$out/index-handwritten.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-handwritten.wasm" "$out/index-x64.wasm"
for width in 8 16; do
  AS_SIMD_TARGET=x64 AS_SIMD_STREAM_FACTOR="$width" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-single-$width.wasm"
done
AS_SIMD_TARGET=x64 AS_SIMD_STREAM_FACTOR=16 AS_SIMD_STREAM_TAIL=1 "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-single-tail.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-single-8.wasm" "$out/index-single-16.wasm" "$out/index-single-tail.wasm"
AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=jsc "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-jsc.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-jsc.wasm"
"$asc" corpora/handwritten/text.ts --config none --enable simd --use AS_SIMD_SPLIT_COUNTS=1 -O3 -o "$out/hand-independent.wasm"
node corpora/check.mjs "$out/hand-independent.wasm" "$out/index-native.wasm" "$out/index-handwritten.wasm"

sh corpora/loop-constants/build-current.sh
