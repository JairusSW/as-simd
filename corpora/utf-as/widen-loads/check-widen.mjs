import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { ShuffleWidener } from "../../../transform/lib/shuffle-widen.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory", []);
const expected = new Map();
for (const width of [1, 2, 4]) {
  for (const start of [0, 8]) {
    for (const base of [0, 16]) {
      const name = `widen-${width}-${start}-${base}`;
      const zero = m.v128.const(Array(16).fill(0));
      const raw = m.v128.load(0, 1, m.i32.const(0));
      const mask = Array.from({ length: 16 }, (_, i) => {
        const within = i % (2 * width);
        return within < width ? base + start + Math.floor(i / (2 * width)) * width + within : 16 - base;
      });
      const shuffle = m.i8x16.shuffle(base ? zero : raw, base ? raw : zero, mask);
      m.addFunction(name, b.none, b.none, [], m.v128.store(0, 1, m.i32.const(32), shuffle));
      m.addFunctionExport(name, name);
      expected.set(name, mask.map(index => (index & 16) === base ? (index & 15) + 1 : 0));
    }
  }
}
const get = i => m.local.get(i, b.v128);
const zero = () => m.v128.const(Array(16).fill(0));
const raw = () => m.v128.load(0, 1, m.i32.const(0));
const mask = [0, 16, 1, 16, 2, 16, 3, 16, 4, 16, 5, 16, 6, 16, 7, 16];
const store = (offset, value) => m.v128.store(0, 1, m.i32.const(offset), value);

m.addFunction("zero-locals", b.none, b.none, [b.v128, b.v128], m.block(null, [
  m.local.set(0, raw()),
  store(32, m.i8x16.shuffle(get(0), m.local.tee(1, zero(), b.v128), mask)),
  store(48, m.i8x16.shuffle(get(0), get(1), mask)),
]));
m.addFunctionExport("zero-locals", "zero-locals");
m.addFunction("changed", b.none, b.none, [b.v128], m.block(null, [
  m.local.set(0, raw()),
  store(32, m.i8x16.shuffle(raw(), get(0), mask)),
]));
m.addFunctionExport("changed", "changed");

const baseline = m.emitBinary();
const pass = new ShuffleWidener(m);
pass.run();
assert.equal(pass.rewrites, 14);
assert.ok(m.validate());
const optimized = m.emitBinary();
const check = async wasm => {
  const { instance: { exports } } = await WebAssembly.instantiate(wasm);
  const bytes = new Uint8Array(exports.memory.buffer);
  bytes.set(Array.from({ length: 16 }, (_, i) => i + 1));
  for (const [name, wanted] of expected) {
    exports[name]();
    assert.deepEqual([...bytes.subarray(32, 48)], wanted);
  }
  exports["zero-locals"]();
  const wanted = [1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8, 0];
  assert.deepEqual([...bytes.subarray(32, 48)], wanted);
  assert.deepEqual([...bytes.subarray(48, 64)], wanted);
  exports.changed();
  assert.deepEqual([...bytes.subarray(32, 48)], wanted.map((n, i) => i % 2 ? 1 : n));
};
await check(baseline);
await check(optimized);
console.log("Shuffle widening matched all lane widths, both operand orders and a changed local.");
