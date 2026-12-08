#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/wago-width
mkdir -p "$out"
for profile in plain hand wago wago-wide wago-gated; do
  src=corpora/applications/index.ts
  enabled=0
  set -- --transform ./transform
  case "$profile" in
    plain) set --;;
    hand) src=corpora/handwritten/index.ts; set --;;
    wago-wide) enabled=unguarded;;
    wago-gated) enabled=1;;
  esac
  AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago AS_SIMD_WAGO_WIDE_STREAMS=$enabled \
    node_modules/.bin/asc "$src" --config none --enable simd -O3 --exportRuntime "$@" \
    -o "$out/$profile.wasm"
done
node corpora/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/wago.wasm" "$out/wago-wide.wasm" "$out/wago-gated.wasm"
node corpora/stream-order/traps.mjs "$out/plain.wasm" "$out/wago.wasm" "$out/wago-wide.wasm" "$out/wago-gated.wasm"
