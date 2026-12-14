#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
root=${AS_SIMD_NIBBLE_MODULES:-build/nibble-lookup}/$arch
for engine in ${AS_SIMD_NIBBLE_ENGINES:-v8 jsc wago}; do
  dir="$root/$engine"
  mkdir -p "$dir"
  compile() {
    node_modules/.bin/asc corpora/nibble-lookup/index.ts --config none -O3 --exportRuntime "$@"
  }
  compile --enable simd -o "$dir/plain.wasm"
  node_modules/.bin/asc corpora/nibble-lookup/hand.ts --config none -O3 --exportRuntime --disable simd \
    -o "$dir/hand.wasm"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE=0 \
    compile --disable simd --transform ./transform -o "$dir/polyfill.wasm"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE=1 AS_SIMD_WORD_NIBBLE_LOOKUP=0 \
    compile --disable simd --transform ./transform -o "$dir/control.wasm" -t "$dir/control.wat"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE=1 AS_SIMD_WORD_NIBBLE_LOOKUP=1 \
    compile --disable simd --transform ./transform -o "$dir/auto.wasm" -t "$dir/auto.wat"
  for profile in hand polyfill control auto; do
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
  done
  if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
    echo "$engine: packed lookup did not change the emitted Wasm" >&2
    exit 1
  fi
  if rg -q 'call \$assembly/v128/lanes/i8x16_swar$' "$dir/auto.wat"; then
    echo "$engine: at least one table still uses the runtime constructor" >&2
    exit 1
  fi
  node corpora/nibble-lookup/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/polyfill.wasm" "$dir/control.wasm" "$dir/auto.wasm"
done
AS_SIMD_TARGET= AS_SIMD_ENGINE= node_modules/.bin/asc corpora/nibble-lookup/scratch.ts --config none -O3 --disable simd --transform ./transform \
  -o "$root/scratch.wasm"
node --input-type=module - "$root/scratch.wasm" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(process.argv[2]), {
  env: { abort() { throw Error("AssemblyScript abort"); } },
});
assert.throws(() => api.lookup(0, api.memory.buffer.byteLength - 8), WebAssembly.RuntimeError);
assert.equal(api.scratch(), 0x0f0e0d0c0b0a0908n);
const base = api.space();
const bytes = new Uint8Array(api.memory.buffer, base, 32);
for (let lane = 0; lane < 16; ++lane) bytes[lane] = (lane * 37) & 255;
api.narrowIndices(base + 16, base);
assert.deepEqual(bytes.slice(16), new Uint8Array(16).fill(1));
JS
