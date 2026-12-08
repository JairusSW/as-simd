#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/wago-applications
asc=node_modules/.bin/asc
mkdir -p "$out"
for profile in plain hand portable x64 wago; do
  source=corpora/applications/index.ts
  engine=
  target=
  set --
  case "$profile" in
    hand) source=corpora/handwritten/index.ts;;
    portable) target=portable; set -- --transform ./transform;;
    x64) target=x64; set -- --transform ./transform;;
    wago) target=x64; engine=wago; set -- --transform ./transform;;
  esac
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_WAGO_WIDE_STREAMS=0 "$asc" "$source" \
    --config none --enable simd -O3 --exportRuntime "$@" -o "$out/$profile.wasm"
done
node corpora/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/portable.wasm" "$out/x64.wasm" "$out/wago.wasm"
