#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/chacha20
mkdir -p "$out"
for mode in plain hand off auto; do
  set --
  hand=0
  fusion=1
  case "$mode" in
    hand) hand=1 ;;
    off) fusion=0; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
  esac
  AS_SIMD_ROTATE_BYTES=$fusion node_modules/.bin/asc corpora/chacha20/index.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm"
done
node corpora/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/off.wasm" "$out/auto.wasm"
node corpora/chacha20/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/off.wasm" "$out/auto.wasm"
for engine in v8 jsc; do
  (unset AS_SIMD_ROTATE_BYTES
   AS_SIMD_ENGINE=$engine AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/chacha20/index.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/$engine.wasm")
done
cmp "$out/v8.wasm" "$out/off.wasm"
cmp "$out/jsc.wasm" "$out/auto.wasm"
node_modules/.bin/asc corpora/chacha20/index.ts --config none --exportRuntime -O3 --use HAND=0 --transform ./transform -o "$out/swar.wasm"
node corpora/chacha20/check.mjs "$out/swar.wasm"
