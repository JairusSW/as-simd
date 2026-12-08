import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { rotateBytes, selectReverseSwizzle, selectRotate8Shifts } from "../lib/byte-rotate.js";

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

{
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  m.addGlobal("calls", b.i32, true, m.i32.const(0));
  m.addFunction("input", b.none, b.v128, [], m.block(null, [
    m.global.set("calls", m.i32.add(m.global.get("calls", b.i32), m.i32.const(1))),
    m.v128.load(0, 1, m.i32.const(1)),
  ], b.v128));
  m.addFunction("calls", b.none, b.i32, [], m.global.get("calls", b.i32));
  m.addFunctionExport("calls", "calls");
  const input = () => m.call("input", [], b.v128);
  const vec = () => m.local.get(0, b.v128);
  const mask = (bytes) => Array.from({length: 16}, (_, i) => (i & ~3) | ((i + bytes) & 3));
  const zero = () => m.v128.const(new Uint8Array(16));
  const write = (ptr, value) => m.v128.store(0, 1, m.i32.const(ptr), value);

  for (const [amount, left, right] of [
    [1, input(), zero()],
    [3, m.local.tee(0, input(), b.v128), vec()],
  ]) {
    const name = "shuffle" + amount;
    const fn = m.addFunction(name, b.none, b.none, [b.v128], m.nop());
    const expr = m.i8x16.shuffle(left, right, mask(amount));
    const selected = selectRotate8Shifts(m, expr, fn);
    assert.notEqual(selected, expr);
    const writes = [write(24, selected)];
    if (amount === 3) writes.push(write(48, vec()));
    b._BinaryenFunctionSetBody(fn, m.block(null, writes));
    m.addFunctionExport(name, name);
    const unsafe = m.i8x16.shuffle(left, input(), mask(amount));
    assert.equal(selectRotate8Shifts(m, unsafe, fn), unsafe);
  }
  assert.ok(m.validate());
  const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.set(Array.from({length: 16}, (_, i) => i * 11 + 5), 1);
  for (const amount of [1, 3]) {
    const calls = api.calls();
    api["shuffle" + amount]();
    assert.equal(api.calls(), calls + 1);
    assert.deepEqual([...bytes.slice(24, 40)], mask(amount).map(i => bytes[1 + i]));
  }
  assert.deepEqual(bytes.slice(48, 64), bytes.slice(1, 17));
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
