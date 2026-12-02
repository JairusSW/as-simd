#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
mkdir -p "$out"
npm run build:transform
asc=node_modules/.bin/asc
src=corpora/packed-records/reverse.ts
"$asc" "$src" --config none --exportRuntime --enable simd -O3 -o "$out/records-native.wasm"
AS_SIMD_TARGET=x64 AS_SIMD_PACKED_TRANSFERS=0 "$asc" "$src" --config none --exportRuntime --enable simd -O3 --transform ./transform -o "$out/records-x64-unfused.wasm"
AS_SIMD_TARGET=x64 "$asc" "$src" --config none --exportRuntime --enable simd -O3 --transform ./transform -o "$out/records-x64.wasm"
for mode in 0 1; do
  AS_SIMD_PACKED_TRANSFERS="$mode" "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/records-swar-$mode.wasm" -t "$out/records-swar-$mode.wat"
done
"$asc" corpora/packed-records/hand.ts --config none --exportRuntime -O3 -o "$out/records-hand.wasm"
node corpora/packed-records/check.mjs "$out/records-native.wasm" "$out/records-x64.wasm" "$out/records-x64-unfused.wasm" "$out/records-swar-0.wasm" "$out/records-swar-1.wasm" "$out/records-hand.wasm"
src=corpora/packed-records/imported.ts
"$asc" "$src" --config none --exportRuntime --enable simd -O3 -o "$out/imported-records-native.wasm"
AS_SIMD_TARGET=x64 AS_SIMD_PACKED_TRANSFERS=0 "$asc" "$src" --config none --exportRuntime --enable simd -O3 --transform ./transform -o "$out/imported-records-isolated.wasm"
AS_SIMD_TARGET=x64 "$asc" "$src" --config none --exportRuntime --enable simd -O3 --transform ./transform -o "$out/imported-records-x64.wasm"
node corpora/packed-records/check.mjs "$out"/imported-records-*.wasm
# These receipts predate zero-vector normalization in escaping arrays.
# Both benchmarks explicitly initialize every element before reading it.
export AS_SIMD_LEGACY_ARRAY_READS=1
src=corpora/packed-records/methods.ts
"$asc" "$src" --config none --enable simd --exportRuntime -O3 -o "$out/methods-native.wasm"
for mode in 0 1; do
  AS_SIMD_PACKED_METHODS="$mode" "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/methods-swar-$mode.wasm"
done
AS_SIMD_PACKED_AT=0 "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/methods-packed.wasm"
node corpora/check.mjs "$out"/methods-*.wasm
for mode in 0 1; do
  AS_SIMD_LINKED_BUFFERS="$mode" "$asc" corpora/packed-records/imported.ts --config none --exportRuntime -O3 --transform ./transform -o "$out/linked-records-$mode.wasm"
done
node corpora/packed-records/check.mjs "$out"/linked-records-*.wasm
