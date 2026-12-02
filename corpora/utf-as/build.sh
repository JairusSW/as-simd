#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
src=${UTF_AS_DIR:-../utf-as}/assembly/utf/utf8.ts
mkdir -p build/corpora
npm run build:transform
for variant in native arm64 x64 swar; do
  set -- --enable simd
  if [ "$variant" != native ]; then set -- "$@" --transform ./transform; fi
  if [ "$variant" = swar ]; then set -- --transform ./transform; fi
  AS_SIMD_TARGET="$variant" node_modules/.bin/asc "$src" --config none --exportRuntime -O3 "$@" -o "build/corpora/utf-$variant.wasm"
done
