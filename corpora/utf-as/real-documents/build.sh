#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)
out=${1:-"$root/build/utf-real"}
arch=${2:-arm64}
case "$arch" in arm64|x64) ;; *) echo "expected arm64 or x64" >&2; exit 1 ;; esac
mkdir -p "$out/node_modules"
ln -sfn "$root/../utf-as" "$out/node_modules/utf-as"
ln -sfn "$root" "$out/node_modules/as-simd"
cp "$root/corpora/utf-as/installed.ts" "$out/installed.ts"
cd "$out"
asc="$root/node_modules/.bin/asc"
"$asc" installed.ts -O3 --enable simd --exportRuntime -o stock.wasm
(unset AS_SIMD_TARGET AS_SIMD_ENGINE
 "$asc" installed.ts -O3 --enable simd --exportRuntime \
   --transform as-simd -o portable.wasm)
for engine in v8 jsc; do
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    "$asc" installed.ts -O3 --enable simd --exportRuntime \
    --transform as-simd -o "default-$engine.wasm"
done
AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_UTF_CONTINUATION=pairwise-adaptive \
  "$asc" installed.ts -O3 --enable simd --exportRuntime \
  --transform as-simd -o pairwise-v8.wasm
