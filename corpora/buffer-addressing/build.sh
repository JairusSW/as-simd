#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
out=build/buffer-addressing
mkdir -p "$out"
compile() {
  node_modules/.bin/asc "$@" --config none --enable simd -O3 --exportRuntime
}
compile corpora/buffer-addressing/index.ts -o "$out/plain.wasm"
mode=0
for profile in cursor index end aligned; do
  compile corpora/buffer-addressing/hand.ts --use BUFFER_SCHEDULE="$mode" \
    -t "$out/$profile.wat" -o "$out/$profile.wasm"
  mode=$((mode + 1))
done
for engine in v8 jsc wago; do
  mkdir -p "$out/$arch/$engine"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    compile corpora/buffer-addressing/index.ts --transform ./transform \
    -o "$out/$arch/$engine/control.wasm"
done
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/cursor.wasm" \
  "$out/index.wasm" "$out/end.wasm" "$out/aligned.wasm"
