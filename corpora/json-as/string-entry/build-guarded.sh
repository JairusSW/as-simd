#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
sibling=$(cd "${JSON_AS_DIR:-../json-as}" && pwd)
out=build/json-short-prefix
src="$out/upstream"
models="$out/models"
existing=build/json-packed-strings
rev=05a114f0f7223ee59513ea6c56a856933496fa58
asc=node_modules/.bin/asc
mkdir -p "$src"
git -C "$sibling" archive "$rev" assembly bench lib transform package.json | tar -x -C "$src"
ln -sfn "$sibling/node_modules" "$src/node_modules"
JSON_AS_DIR="$PWD/$src" AS_SIMD_MODEL_OUT="$models" AS_SIMD_MODEL_PREPARE_ONLY=1 node corpora/json-as/build-models.mjs twitter
patch -s -p1 -d "$src" < corpora/json-as/string-entry/guarded-prefix.patch
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8
build_probe() {
  mode=$1
  "$asc" "$models/twitter.ts" --config none --enable simd -O3 --exportRuntime \
    --transform "./$src/transform" --transform ./transform --use ORACLE_PREFIX="$mode" -o "$out/twitter-$mode.wasm"
}
jobs=""
for mode in 0 1 2 3; do
  build_probe "$mode" &
  jobs="$jobs $!"
done
failed=0
for job in $jobs; do wait "$job" || failed=1; done
test "$failed" -eq 0
patch -s -p1 -d "$src" < corpora/json-as/string-entry/split-pair.patch
build_probe 4
AS_SIMD_MODEL_PREPARE_ONLY=1 node corpora/json-as/packed-strings/build.mjs arm64
"$asc" "$existing/models/twitter.ts" --config none --enable simd -O3 --exportRuntime \
  --transform "./$existing/upstream/transform" -o "$out/twitter-plain.wasm"
AS_SIMD_ENGINE=wago "$asc" "$existing/models/twitter.ts" --config none -O3 --exportRuntime \
  --transform "./$existing/upstream/transform" --transform ./transform \
  -o "$out/twitter-swar.wasm" -t "$out/twitter-swar.wat"
wasm-tools validate --features=-simd,-relaxed-simd "$out/twitter-swar.wasm"
AS_SIMD_ENGINE=wago AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_INLINE_WORDS=1 \
  "$asc" "$existing/models/twitter.ts" --config none -O3 --exportRuntime \
  --transform "./$existing/upstream/transform" --transform ./transform -o "$out/twitter-swar-packed.wasm"
wasm-tools validate --features=-simd,-relaxed-simd "$out/twitter-swar-packed.wasm"
