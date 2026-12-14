import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { nibbleTableStore, nibbleTableBlock } from "../lib/nibble-tables.js";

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
  () => "(unreachable)",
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

// This is a value inside a larger expression. The saved bit plane is read
// after the substitution, and the input parameter can be used repeatedly.
function circuit(distance) {
  const operand = `(v128.and
    (i8x16.shr_u (local.get $x) (i32.const ${distance}))
    (v128.const i32x4 0x11111111 0x11111111 0x11111111 0x11111111))`;
  const m = b.parseText(`(module (memory (export "memory") 1)
    (func $work (param $x v128) (result v128) (local $plane v128)
      (v128.xor
        (block (result v128)
          (local.set $plane (i8x16.shr_u (local.get $x) (i32.const 1)))
          (i8x16.shl
            (v128.or ${operand}
              (v128.and (local.get $plane)
                (v128.const i32x4 0x11111111 0x11111111 0x11111111 0x11111111)))
            (i32.const 1)))
        (local.get $plane)))
    (func (export "apply") (v128.store (i32.const 0)
      (call $work (v128.load (i32.const 0))))))`);
  m.setFeatures(b.Features.SIMD128);
  return m;
}
for (const distance of [2, 4]) {
  const m = circuit(distance);
  const f = m.getFunction("work");
  const outer = b.getFunctionInfo(f).body;
  const block = b.getExpressionInfo(outer).left;
  const replacement = nibbleTableBlock(m, f, block);
  if (distance === 4) {
    // Each output would mix bits 1 and 4 nonlinearly across nibbles.
    assert.equal(replacement, 0);
  } else {
    assert.ok(replacement);
    const original = (await WebAssembly.instantiate(m.emitBinary())).instance
      .exports;
    b._BinaryenBinarySetLeft(outer, replacement);
    assert.ok(m.validate());
    const optimized = (await WebAssembly.instantiate(m.emitBinary())).instance
      .exports;
    for (let offset = 0; offset < 256; offset += 16) {
      const outputs = [original, optimized].map((api) => {
        const bytes = new Uint8Array(api.memory.buffer, 0, 16);
        bytes.set(Array.from({ length: 16 }, (_, i) => offset + i));
        api.apply();
        return bytes.slice();
      });
      assert.deepEqual(...outputs);
    }
  }
  m.dispose();
}
