import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { nibbleTableStore } from "../lib/nibble-tables.js";

function make(value) {
  let x = "(local.tee $saved (v128.load (local.get $src)))";
  for (let i = 0; i < 8; i++) {
    const mask = i % 2 ? "0x77777777" : "0xeeeeeeee";
    const shift = i % 2 ? "shr_u" : "shl";
    x = `(v128.and (i64x2.${shift} ${x} (i32.const 1)) (v128.const i32x4 ${Array(4).fill(mask).join(" ")}))`;
  }
  const m = b.parseText(`(module (memory (export "memory") 1)
    (func $test (export "test") (param $dst i32) (param $src i32) (local $saved v128)
      (v128.store (local.get $dst) ${value(x)})
      (v128.store offset=16 (local.get $dst) (local.get $saved))))`);
  m.setFeatures(b.Features.SIMD128);
  const f = m.getFunction("test");
  const body = b.getFunctionInfo(f).body;
  const original = b.getExpressionInfo(body).children[0];
  return { m, body, replacement: nibbleTableStore(m, f, original) };
}

for (const unsupported of [
  (x) => `(i8x16.add ${x} (local.get $saved))`,
  (x) => `(i64x2.shl ${x} (i32.const 4))`,
  (x) => `(v128.or ${x} (i64x2.shr_u (local.get $saved) (i32.const 3)))`,
  (x) => `(v128.xor ${x} (v128.const i32x4 0 0 1 0))`,
  (x) => `(v128.xor ${x} (v128.load (local.get $src)))`,
]) {
  const { m, replacement } = make(unsupported);
  assert.equal(replacement, 0);
  m.dispose();
}
const { m, body, replacement } = make(
  (x) => `(v128.xor ${x} (v128.const i32x4 -1 -1 -1 -1))`,
);
assert.ok(replacement);
const instantiate = async () =>
  (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
const original = await instantiate();
b._BinaryenBlockSetChildAt(body, 0, replacement);
assert.ok(m.validate());
const optimized = await instantiate();
m.dispose();
for (let i = 0; i < 256; i++) {
  const snapshots = [original, optimized].map((api) => {
    const bytes = new Uint8Array(api.memory.buffer, 0, 96);
    for (let j = 0; j < bytes.length; j++) bytes[j] = i + 17 * j;
    api.test(4, 11);
    return bytes.slice();
  });
  assert.deepEqual(...snapshots);
}
console.log(
  "Nibble lookup synthesis preserved affine constants and live locals and rejected cross-byte dependencies.",
);
