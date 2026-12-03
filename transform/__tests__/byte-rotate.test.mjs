import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { rotateBytes, selectReverseSwizzle } from "../lib/byte-rotate.js";

for (const [width, lanes] of [[16, "i16x8"], [32, "i32x4"], [64, "i64x2"]]) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const input = () => m.local.get(0, b.v128);
  for (let left = 8; left < width; left += 8) for (const reverse of [false, true]) {
    const right = width - left;
    const first = m.local.tee(0, m.v128.load(0, 1, m.i32.const(1)), b.v128);
    const parts = reverse
      ? [m[lanes].shr_u(first, m.i32.const(right + width)), m[lanes].shl(input(), m.i32.const(left))]
      : [m[lanes].shl(first, m.i32.const(left)), m[lanes].shr_u(input(), m.i32.const(right))];
    const joined = reverse ? m.v128.or(...parts) : m.v128.xor(...parts);
    const rotated = rotateBytes(m, joined);
    assert.equal(b.getExpressionId(rotated), b.SIMDShuffleId);
    const name = "rotate" + left + reverse;
    m.addFunction(name, b.none, b.none, [b.v128], m.block(null, [
      m.v128.store(0, 1, m.i32.const(24), rotated),
      m.v128.store(0, 1, m.i32.const(48), input()),
    ]));
    m.addFunctionExport(name, name);
  }
  for (const [left, right] of [[0, 0], [1, width - 1], [8, width - 7]]) {
    const expr = m.v128.or(m[lanes].shl(input(), m.i32.const(left)), m[lanes].shr_u(input(), m.i32.const(right)));
    assert.equal(rotateBytes(m, expr), expr);
  }
  assert.ok(m.validate());
  const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.set(Array.from({length:16}, (_, i) => i * 13 + 3), 1);
  for (let left = 8; left < width; left += 8) for (const reverse of [false, true]) {
    api["rotate" + left + reverse]();
    for (let i = 0; i < 16; i++) {
      const size = width / 8, base = i - (i % size);
      assert.equal(bytes[24 + i], bytes[1 + base + (i % size + size - left / 8) % size]);
      assert.equal(bytes[48 + i], bytes[1 + i]);
    }
  }
  m.dispose();
}

// A shuffle must evaluate its second operand even if every lane selects the first.
{
  const m = new b.Module();
  const mask = Array.from({ length: 16 }, (_, i) => i ^ 3);
  const input = () => m.local.get(0, b.v128);
  for (const right of [m.v128.load(0, 1, m.i32.const(-1)), m.local.tee(1, input(), b.v128)]) {
    const expr = m.i8x16.shuffle(input(), right, mask);
    assert.equal(selectReverseSwizzle(m, expr), expr);
  }
  const pure = m.i8x16.shuffle(input(), input(), mask);
  assert.notEqual(selectReverseSwizzle(m, pure), pure);
  m.dispose();
}
