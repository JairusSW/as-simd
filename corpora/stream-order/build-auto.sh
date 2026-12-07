#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
target=${1:-x64}
out=build/corpora/stream-order
asc=node_modules/.bin/asc
mkdir -p "$out"
"$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime -o "$out/native.wasm"
for engine in v8 jsc wago; do
  for factor in 0 4 8 i16-pair; do
    AS_SIMD_TARGET=$target AS_SIMD_ENGINE=$engine AS_SIMD_GROUPED_STORES=$factor \
      "$asc" corpora/applications/index.ts --config none --enable simd -O3 \
      --exportRuntime --transform ./transform -o "$out/$target-$engine-$factor.wasm"
  done
done
set -- "$out/native.wasm" "$out/$target"-*.wasm
node corpora/check.mjs "$@"
node corpora/stream-order/traps.mjs "$@"

for factor in 0 4; do
  AS_SIMD_TARGET=$target AS_SIMD_GROUPED_STORES=$factor \
    "$asc" corpora/applications/index.ts --config none --enable simd --enable threads \
    --sharedMemory --maximumMemory 64 -O3 --exportRuntime --transform ./transform \
    -o "$out/shared-$target-$factor.wasm"
done
cmp "$out/shared-$target-0.wasm" "$out/shared-$target-4.wasm"
