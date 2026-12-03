#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
# Historical passes in rebuild.sh use different optimizer profiles.
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
out=build/corpora/packed-length
mkdir -p "$out"
src=${UTF_AS_DIR:-../utf-as}/assembly/utf/length.ts
for mode in plain x64 auto portable portable-off compare lookup compare4 lookup4; do
  batch=0
  target=x64
  case "$mode" in
    plain) set -- "$src" ;;
    portable) target=; batch=1; set -- "$src" --transform ./transform ;;
    portable-off) target=; set -- "$src" --transform ./transform ;;
    auto) batch=1; set -- "$src" --transform ./transform ;;
    x64) set -- "$src" --transform ./transform ;;
    compare) set -- corpora/utf-length/packed/count.ts --use LOOKUP=0 --use INDEPENDENT=0 ;;
    lookup) set -- corpora/utf-length/packed/count.ts --use LOOKUP=1 --use INDEPENDENT=0 ;;
    compare4) set -- corpora/utf-length/packed/count.ts --use LOOKUP=0 --use INDEPENDENT=1 ;;
    lookup4) set -- corpora/utf-length/packed/count.ts --use LOOKUP=1 --use INDEPENDENT=1 ;;
  esac
  AS_SIMD_BATCH_COUNTS="$batch" AS_SIMD_TARGET="$target" node_modules/.bin/asc "$@" --config none --enable simd -O3 -o "$out/$mode.wasm"
done
node corpora/utf-length/packed/check.mjs
node corpora/utf-length/packed/live.mjs
for width in 2 8; do
  AS_SIMD_BATCH_COUNTS=1 AS_SIMD_BATCH_WIDTH="$width" AS_SIMD_TARGET=x64 node_modules/.bin/asc "$src" --config none --enable simd -O3 --transform ./transform -o "$out/width$width.wasm"
done
(
  unset AS_SIMD_BATCH_COUNTS AS_SIMD_BATCH_WIDTH AS_SIMD_TARGET
  node_modules/.bin/asc "$src" --config none --enable simd -O3 --transform ./transform -o "$out/default.wasm"
)
cmp "$out/default.wasm" "$out/portable.wasm"
