#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
out=build/xjb-decimal-carry
mkdir -p "$out"
for variant in control carry; do
  enabled=0
  if [ "$variant" = carry ]; then enabled=1; fi
  AS_SIMD_XJB_DECIMAL_CARRY="$enabled" node_modules/.bin/asc corpora/json-as/float-digits/carry.ts \
    --config none --enable simd --transform ./transform -O3 -o "$out/dtoa-$variant.wasm"
done
node corpora/json-as/float-digits/check.mjs "$out" control carry
