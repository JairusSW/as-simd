import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import AsSimdTransform from "../lib/index.js";

const input = `(module
  (memory (export "memory") 1)
  (func $copy (param $dst i32) (param $src i32)
    (v128.store (local.get $dst) (v128.load (local.get $src))))
  (func (export "copy") (param i32 i32)
    (call $copy (local.get 0) (local.get 1))))`;

function compile(engine) {
  const m = binaryen.parseText(input);
  m.setFeatures(binaryen.Features.SIMD128);
  const original = m.emitBinary();
  process.env.AS_SIMD_ENGINE = engine;
  new AsSimdTransform().afterCompile(m);
  assert.ok(m.validate());
  const result = m.emitBinary();
  m.dispose();
  return { original, result };
}

const previous = process.env.AS_SIMD_ENGINE;
try {
  const control = compile("v8");
  assert.notDeepEqual(control.original, control.result, "the ordinary pipeline should inline the call");
  const wago = compile("wago");
  assert.deepEqual(wago.original, wago.result);
} finally {
  if (previous === undefined) delete process.env.AS_SIMD_ENGINE;
  else process.env.AS_SIMD_ENGINE = previous;
}
