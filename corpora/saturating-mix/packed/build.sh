#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
engine=$2
out=build/packed-saturation/$arch-$engine
mkdir -p "$out"
for mode in plain boxed control mask subtract predicted auto branch; do
  set --
  method=0
  feature=--disable
  opt=1
  entry=plain
  signed=0
  case $mode in
    plain) feature=--enable;;
    boxed) set -- --transform ./transform; opt=0;;
    control) set -- --transform ./transform;;
    auto) set -- --transform ./transform; signed=1;;
    branch) set -- --transform ./transform; signed=branch;;
    mask) method=1; entry=index;;
    subtract) method=2; entry=index;;
    predicted) method=3; entry=index;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE=$opt AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_SIGNED_SATURATION="$signed" \
    node_modules/.bin/asc corpora/saturating-mix/packed/"$entry".ts --config none "$feature" simd -O3 \
      --exportRuntime --use "PACKED_MODE=$method" "$@" -o "$out/$mode.wasm"
done
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/mask.wasm" "$out/subtract.wasm" "$out/predicted.wasm" "$out/auto.wasm" "$out/branch.wasm"

if [ "$arch" = x64 ] || [ "$arch" = arm64 ]; then
  unset AS_SIMD_WORD_SIGNED_SATURATION
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE=1 AS_SIMD_WORD_ARITHMETIC=1 \
    node_modules/.bin/asc corpora/saturating-mix/packed/plain.ts --config none --disable simd -O3 \
      --exportRuntime --use PACKED_MODE=0 --transform ./transform -o "$out/default.wasm"
  cmp "$out/auto.wasm" "$out/default.wasm"
fi
node corpora/saturating-mix/packed/check.mjs "$out"
