#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats/strict-dot
mkdir -p "$out"
for mode in plain control hand one two four thread-control thread-two; do
  simd=--disable
  hand=0
  schedule=0
  set -- --transform ./transform
  case "$mode" in
    plain) simd=--enable; set -- ;;
    hand) hand=1; set -- ;;
    one) schedule=1 ;;
    two) schedule=2 ;;
    four) schedule=4 ;;
    thread-control|thread-two)
      set -- "$@" --enable threads --sharedMemory --maximumMemory 64
      if [ "$mode" = thread-two ]; then schedule=2; fi
      ;;
  esac
  AS_SIMD_WORD_FLOAT_DOT="$schedule" node_modules/.bin/asc corpora/float-formats/strict-dot.ts \
    --config none "$simd" simd -O3 --exportRuntime --use "HAND=$hand" "$@" \
    -o "$out/$mode.wasm" -t "$out/$mode.wat"
  case "$mode" in
    plain) ;;
    *) wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode.wasm" ;;
  esac
  case "$mode" in
    one|two|four)
      if ! rg -q 'f32\.mul' "$out/$mode.wat" || ! rg -q 'f64\.mul' "$out/$mode.wat" ||
         rg -q 'call .*__new\b' "$out/$mode.wat"; then
        echo "Strict dot schedule $mode did not lower to allocation-free scalar FP" >&2
        exit 1
      fi
      ;;
  esac
done
# Keep the allocating control out of the raw memory-end tests.
node corpora/float-formats/check-strict-dot.mjs "$out/plain.wasm" "$out/hand.wasm" \
  "$out/one.wasm" "$out/two.wasm" "$out/four.wasm"
cmp "$out/thread-control.wasm" "$out/thread-two.wasm"

for engine in v8 jsc wago; do
  env -u AS_SIMD_WORD_FLOAT_DOT AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
    node_modules/.bin/asc corpora/float-formats/strict-dot.ts --config none --disable simd -O3 --exportRuntime \
      --use HAND=0 --transform ./transform -o "$out/$engine-default.wasm" -t "$out/$engine-default.wat"
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/$engine-default.wasm"
done
node --input-type=module - "$out" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const body = (file, kernel) => {
  const start = ` (func $corpora/float-formats/strict-dot/${kernel} (`;
  const wat = readFileSync(`${dir}/${file}.wat`, "utf8");
  const offset = wat.indexOf(start);
  assert.ok(offset >= 0, `${file} is missing ${kernel}`);
  return wat.slice(offset, wat.indexOf("\n )", offset));
};
for (const [engine, f32, f64] of [["v8", "one", "four"], ["jsc", "one", "four"], ["wago", "four", "two"]]) {
  assert.equal(body(engine + "-default", "fp32Dot"), body(f32, "fp32Dot"));
  assert.equal(body(engine + "-default", "fp64Dot"), body(f64, "fp64Dot"));
}
JS
