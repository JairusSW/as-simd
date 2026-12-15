#!/bin/sh
set -eu

out=${1:-build/pcm-x64}
source=corpora/stream-order/pcm-x64
mkdir -p "$out"

plain() {
  node_modules/.bin/asc "$source/$1.ts" --config none --enable simd -O3 --exportRuntime -o "$out/$1.wasm"
}

profile() {
  name=$1 engine=$2 feature=$3
  shift 3
  env AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" "$@" node_modules/.bin/asc "$source/plain.ts" \
    --config none "$feature" simd -O3 --exportRuntime --transform ./transform -o "$out/$name.wasm"
}

plain plain
plain hand
for engine in v8 jsc wago; do
  profile "$engine-default" "$engine" --enable AS_SIMD_X64_ALIGNED_STORES=0
  profile "swar-$engine" "$engine" --disable
done
for engine in v8 jsc; do
  profile "$engine-candidate" "$engine" --enable
  node corpora/stream-order/traps.mjs --shifted-binary "$out/plain.wasm" "$out/$engine-candidate.wasm"
done
profile polyfill v8 --disable AS_SIMD_OPTIMIZE=0
for shape in ordered4 ordered8 pairs4 pairs8 loads4 loads8 tiles4 tiles8 end4 pipeline4; do
  profile "$shape" v8 --enable AS_SIMD_GROUPED_STORES="$shape"
done
profile generic v8 --enable AS_SIMD_STREAM_PRESET=0 AS_SIMD_X64_ALIGNED_STORES=0
profile serial v8 --enable AS_SIMD_UNROLL=0 AS_SIMD_X64_ALIGNED_STORES=0

for engine in v8 jsc; do
  for shape in stores both-inputs; do
    module="$engine-$shape"
    profile "$module" "$engine" --enable AS_SIMD_BINARY_SHIFTED_STREAM="$shape" AS_SIMD_X64_ALIGNED_STORES=0
    node corpora/stream-order/traps.mjs --shifted-binary "$out/plain.wasm" "$out/$module.wasm"
  done
done

node corpora/check.mjs "$out/plain.wasm" "$out/"*.wasm
# The boxed polyfill uses the managed heap. The checker above gives it
# pinned allocations. The raw-memory trap fixture has no such allocation.
set --
for wasm in "$out/"*.wasm; do
  if [ "$wasm" != "$out/polyfill.wasm" ]; then set -- "$@" "$wasm"; fi
done
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$@"

node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";

let state = 0x13579bdf;
const bytes = Buffer.alloc(4096);
for (let index = 0; index < bytes.length; index++) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  bytes[index] = state;
}
writeFileSync(process.argv[2], bytes);
JS
mkdir -p "$out/applications"
cp corpora/applications/run.mjs "$out/applications/"
cp corpora/host-snapshot.mjs "$out/"
cp "$source/measure.sh" "$out/"
git rev-parse HEAD > "$out/revision"
node_modules/.bin/asc --version > "$out/asc"
