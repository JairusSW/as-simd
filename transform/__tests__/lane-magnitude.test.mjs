import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseLaneMagnitude } from "../lib/lane-magnitude.js";
const x = "(local.get 0)",
  s = "(local.get 1)";
const sub = `(i16x8.sub (v128.xor ${x} ${s}) ${s})`;
const add = `(v128.xor ${s} (i16x8.add ${s} ${x}))`;
function check(result, sign, expected) {
  const m = b.parseText(`(module (memory 1) (func $f (param v128) (local v128)
    (local.set 1 ${sign}) ${result}))`);
  const body = b.getFunctionInfo(m.getFunction("f")).body;
  assert.equal(fuseLaneMagnitude(m, body), expected);
  assert.equal(m.emitText().includes("i16x8.abs"), expected);
  m.dispose();
}
const sign = `(i16x8.shr_s ${x} (i32.const 31))`;
for (const expr of [sub, add]) check(`(local.set 0 ${expr})`, sign, true);
for (const bad of [
  sign.replace("31", "14"),
  sign.replace("shr_s", "shr_u"),
  sign.replace("i16x8", "i8x16"),
])
  check(`(local.set 0 ${sub})`, bad, false);
check(
  `(v128.store (block (result i32) (local.set 0 ${s}) (i32.const 0)) ${sub})`,
  sign,
  false,
);

// The second store exposes the sign mask and the return exposes the value
// assigned by the tee. Neither definition can be discarded during fusion.
const m = b.parseText(`(module (memory (export "memory") 1)
  (func $f (export "f") (param i32) (result i32) (local v128 v128)
    (local.set 2 (i16x8.shr_s
      (local.tee 1 (v128.load (local.get 0))) (i32.const 15)))
    (v128.store (i32.const 32) (i16x8.sub
      (v128.xor (local.get 1) (local.get 2)) (local.get 2)))
    (v128.store (i32.const 48) (local.get 2))
    (i16x8.extract_lane_s 0 (local.get 1))))`);
m.setFeatures(b.Features.SIMD128);
const instantiate = () =>
  new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
const original = instantiate();
assert.ok(fuseLaneMagnitude(m, b.getFunctionInfo(m.getFunction("f")).body));
const optimized = instantiate();
m.dispose();
for (const api of [original, optimized]) {
  const words = new Int16Array(api.memory.buffer);
  words.set([-32768, -3, -1, 0, 1, 2, 32000, 32767]);
  assert.equal(api.f(0), -32768);
  assert.deepEqual(
    [...words.slice(16, 24)],
    [-32768, 3, 1, 0, 1, 2, 32000, 32767],
  );
  assert.deepEqual([...words.slice(24, 32)], [-1, -1, -1, 0, 0, 0, 0, 0]);
}
