#!/bin/sh
# The installed-utf benchmark stages the pinned utf-as dependency.
set -eu
cd "$(dirname "$0")/../../.."
# Reproduce the portable optimizer used for the recorded decoder listings.
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
export AS_SIMD_HORIZONTAL_SUM=0 AS_SIMD_LATE_LOOPS=0
root=$PWD
stage=$root/build/corpora/utf-word-packing
cp corpora/utf-as/decode-prefix/index.ts "$stage/decode-prefix.ts"
cd "$stage"
for gp in 0 1 2; do
  "$root/node_modules/.bin/asc" decode-prefix.ts --config none --enable simd --exportRuntime -O3 --use GP=$gp --transform as-simd -o "prefix-$gp.wasm"
done
node "$root/corpora/utf-as/run.mjs" simd-auto.wasm prefix-0.wasm prefix-1.wasm prefix-2.wasm --verify
cd "$root"
node corpora/utf-as/decode-prefix/check.mjs
