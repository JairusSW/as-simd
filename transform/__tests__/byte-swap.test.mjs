import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { shuffleByteSwap } from "../lib/byte-swap.js";

function build(mask, distance, up = distance, liveDelta = false) {
  const m = b.parseText(`(module (memory (export "memory") 1)
    (func $f (export "f") (local $x v128) (local $delta v128)
      (v128.store (i32.const 0)
        (block (result v128)
          (local.set $delta (v128.and
            (v128.xor (local.tee $x (v128.load (i32.const 0)))
              (i64x2.shr_u (local.get $x) (i32.const ${distance})))
            (v128.const i8x16 ${mask.join(" ")})))
          (v128.xor (local.get $x)
            (v128.xor (local.get $delta)
              (i64x2.shl (local.get $delta) (i32.const ${up}))))))
      ${liveDelta ? "(v128.store offset=16 (i32.const 0) (local.get $delta))" : ""}))`);
  m.setFeatures(b.Features.SIMD128);
  const body = b.getExpressionInfo(b.getFunctionInfo(m.getFunction("f")).body);
  const store =
    body.id === b.BlockId ? b.getExpressionInfo(body.children[0]) : body;
  return { m, block: store.value };
}
for (let k = 1; k <= 7; k++) {
  const mask = Array(16).fill(0);
  mask[0] = mask[15 - k] = 255;
  const { m, block } = build(mask, (k + 8) * 8, k * 8 + 64, true);
  const load = async () =>
    (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  const original = await load();
  assert.ok(shuffleByteSwap(m, block));
  assert.ok(m.validate());
  const fused = await load();
  const outputs = [original, fused].map((api) => {
    const bytes = new Uint8Array(api.memory.buffer, 0, 32);
    bytes.set(Array.from({ length: 16 }, (_, i) => (i * 179 + k) & 255));
    api.f();
    return bytes.slice();
  });
  assert.deepEqual(...outputs);
  m.dispose();
}
for (const [selected, byte, down, up] of [
  [[1, 2], 255, 8, 8],
  [[7], 255, 8, 8],
  [[0], 127, 8, 8],
  [[0], 255, 9, 9],
  [[0], 255, 8, 16],
]) {
  const mask = Array(16).fill(0);
  for (const i of selected) mask[i] = byte;
  const { m, block } = build(mask, down, up);
  assert.equal(shuffleByteSwap(m, block), 0);
  m.dispose();
}
console.log(
  "Byte exchanges matched across both lanes and preserved live deltas.",
);
