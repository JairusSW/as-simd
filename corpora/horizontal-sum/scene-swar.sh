#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/scene-word-residuals
mkdir -p "$out"
for engine in v8 jsc wago; do
  set --
  if [ "$engine" = v8 ]; then set -- --exportRuntime; fi
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=$engine AS_SIMD_WORD_BYTE_PRODUCTS=1 \
    node_modules/.bin/asc corpora/horizontal-sum/scene-swar-check.ts --config none --disable simd \
      --runtime stub --noAssert -O3 --use HAND=0 --transform ./transform "$@" -o "$out/check-$engine.wasm"
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/check-$engine.wasm"
done
node --input-type=module -e '
  import assert from "node:assert/strict";
  import { allocationCounter } from "./corpora/allocation-counter.mjs";
  const api = await allocationCounter(process.argv[1]);
  const before = api.allocations.value;
  api.verify();
  assert.equal(api.allocations.value, before, "the scene and halfword reductions stay in packed words");
' "$out/check-v8.wasm"
bun --eval '
  const bytes = await Bun.file(process.argv[1]).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes);
  instance.exports.verify();
' "$out/check-jsc.wasm"
wago run "$out/check-wago.wasm" --invoke verify --bare --offline --no-input
