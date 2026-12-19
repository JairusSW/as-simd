#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
engine=${2:?v8, jsc, or wago}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
case "$engine" in v8|jsc|wago) ;; *) exit 2 ;; esac
out="build/relative-shifts/$arch/$engine"
mkdir -p "$out"
src=corpora/alu-mix/relative-shifts.ts
asc=node_modules/.bin/asc
"$asc" "$src" --config none --enable simd --exportRuntime -O3 -o "$out/stock.wasm"
AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MIXED_ADDRESS_ARITH=0 \
  "$asc" "$src" --config none --enable simd --exportRuntime -O3 \
  --transform ./transform -o "$out/control.wasm"
AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
  "$asc" "$src" --config none --enable simd --exportRuntime -O3 \
  --transform ./transform -o "$out/default.wasm"
AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MIXED_ADDRESS_ARITH=1 \
  "$asc" "$src" --config none --enable simd --exportRuntime -O3 \
  --transform ./transform -o "$out/candidate.wasm"
node corpora/alu-mix/check-relative-shifts.mjs "$out/stock.wasm" "$out/control.wasm" "$out/default.wasm" "$out/candidate.wasm"
if [ "$arch" = arm64 ] && [ "$engine" != wago ]; then
  cmp "$out/default.wasm" "$out/candidate.wasm"
else
  cmp "$out/default.wasm" "$out/control.wasm"
fi
