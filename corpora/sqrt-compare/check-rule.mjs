import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { SqrtComparisons } from "../../transform/lib/sqrt-compare.js";

const raw = (n, width) => {
  const view = new DataView(new ArrayBuffer(8));
  if (width === 32) {
    view.setFloat32(0, n, true);
    return BigInt(view.getUint32(0, true));
  }
  view.setFloat64(0, n, true);
  return view.getBigUint64(0, true);
};
function write(view, offset, width, bits) {
  if (width === 32) view.setUint32(offset, Number(bits), true);
  else view.setBigUint64(offset, bits, true);
}
function number(bits, width) {
  const view = new DataView(new ArrayBuffer(8));
  write(view, 0, width, bits);
  return width === 32 ? view.getFloat32(0, true) : view.getFloat64(0, true);
}

const module = new b.Module();
module.setFeatures(b.Features.SIMD128);
module.setMemory(1, 1, "memory");
module.addFunctionImport("record", "env", "record", b.i32, b.i32);
const transform = new SqrtComparisons(module);
const tests = [];
let state = 0x17afe4a5;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state;
}
const compare = (ops) => [ops.lt, ops.le, ops.gt, ops.ge, ops.eq, ops.ne];
for (const width of [32, 64]) {
  const sign = 1n << BigInt(width - 1);
  const inf = raw(Infinity, width);
  const cutoffs = [
    0n, sign, 1n, 2n, 3n, raw(0.5, width), raw(1, width) - 1n, raw(1, width), raw(1, width) + 1n,
    raw(2, width), raw(0.05, width), raw(Math.SQRT2, width), raw(-0.1, width), sign | 1n,
    inf - 1n, inf, inf | sign, inf + 1n, inf | sign | 1n,
    raw(Math.sqrt(number(inf - 1n, width)), width),
    raw(Math.sqrt(number(1n, width)), width),
  ];
  for (let i = 0; i < 15; i++) cutoffs.push((BigInt(next()) << BigInt(width - 32)) & (sign - 1n));
  for (const vector of [false, true]) {
    const count = vector ? 128 / width : 1;
    const ops = vector ? width === 32 ? module.f32x4 : module.f64x2 : width === 32 ? module.f32 : module.f64;
    for (let offset = 0; offset < cutoffs.length; offset += count) {
      const constants = Array.from({ length: count }, (_, i) => cutoffs[(offset + i) % cutoffs.length]);
      for (const [predicate, cmp] of compare(ops).entries()) {
        for (const reverse of [false, true]) {
          const name = `case${tests.length}`;
          const ptr = () => module.call("record", [module.i32.const(0)], b.i32);
          const lhs = ops.sqrt(vector ? module.v128.load(0, 1, ptr()) : ops.load(0, 1, ptr()));
          const bytes = new Uint8Array(16);
          const view = new DataView(bytes.buffer);
          constants.forEach((bits, lane) => write(view, lane * (width / 8), width, bits));
          const rhs = vector ? module.v128.const([...bytes]) : ops.const(number(constants[0], width));
          const value = reverse ? cmp(rhs, lhs) : cmp(lhs, rhs);
          const stock = module.copyExpression(value);
          const out = (v) => vector ? module.v128.store(0, 1, module.i32.const(16), v) :
            module.i32.store(0, 1, module.i32.const(16), v);
          module.addFunction(name + "Stock", b.none, b.none, [], out(stock));
          const optimized = module.addFunction(name, b.none, b.none, [], module.nop());
          const folded = transform.lower(value, optimized);
          assert.notEqual(folded, value, `${width} ${predicate} ${constants}`);
          b._BinaryenFunctionSetBody(optimized, out(folded));
          module.addFunctionExport(name, name);
          module.addFunctionExport(name + "Stock", name + "Stock");
          tests.push({ name, width, count, constants });
        }
      }
    }
    const name = `square${tests.length}`;
    const type = vector ? b.v128 : width === 32 ? b.f32 : b.f64;
    const ptr = module.call("record", [module.i32.const(0)], b.i32);
    const input = vector ? module.v128.load(0, 1, ptr) : ops.load(0, 1, ptr);
    const squared = ops.mul(module.local.tee(0, input, type), module.local.get(0, type));
    const bound = vector ? ops.splat(width === 32 ? module.f32.const(2) : module.f64.const(2)) : ops.const(2);
    const value = ops.le(ops.sqrt(squared), bound);
    const out = (v) => vector ? module.v128.store(0, 1, module.i32.const(16), v) :
      module.i32.store(0, 1, module.i32.const(16), v);
    module.addFunction(name + "Stock", b.none, b.none, [type], out(module.copyExpression(value)));
    const optimized = module.addFunction(name, b.none, b.none, [type], module.nop());
    const folded = transform.lower(value, optimized);
    assert.equal(b.getExpressionInfo(folded).op, b.getExpressionInfo(value).op, "a square only needs the upper bound");
    assert.notEqual(folded, value);
    b._BinaryenFunctionSetBody(optimized, out(folded));
    module.addFunctionExport(name, name);
    module.addFunctionExport(name + "Stock", name + "Stock");
    tests.push({ name, width, count, constants: Array(count).fill(raw(2, width)) });
  }
}
assert.ok(module.validate());
b.setOptimizeLevel(3);
module.optimize();
assert.ok(module.validate());
let calls = 0, trap = false;
const { instance: { exports: api } } = await WebAssembly.instantiate(module.emitBinary(), {
  env: { record() { calls++; return trap ? 65535 : 0; } },
});
const memory = new DataView(api.memory.buffer);
function evaluate(name, size) {
  calls = 0;
  api[name]();
  assert.equal(calls, 1, name);
  return Buffer.from(new Uint8Array(api.memory.buffer, 16, size));
}
for (const { name, width, count, constants } of tests) {
  const sign = 1n << BigInt(width - 1), inf = raw(Infinity, width), mask = 2n * sign - 1n;
  for (let i = 0; i < 48; i++) {
    for (const [lane, threshold] of constants.entries()) {
      const root = number(threshold, width);
      const square = raw(root * root, width);
      const random = (BigInt(next()) << BigInt(width - 32)) | BigInt(width === 64 ? next() : 0);
      const edges = [0n, sign, 1n, sign | 1n, inf, inf | sign, inf + 1n, inf | sign | 1n, inf - 1n, random];
      const bits = i < edges.length ? edges[i] : i < 29 ? (square + BigInt(i - 19)) & mask : random & mask;
      write(memory, lane * (width / 8), width, bits);
    }
    const size = count === 1 ? 4 : 16;
    assert.deepEqual(evaluate(name, size), evaluate(name + "Stock", size), `${name} sample ${i}`);
  }
  trap = true;
  calls = 0;
  assert.throws(api[name], WebAssembly.RuntimeError);
  assert.equal(calls, 1);
  trap = false;
}
console.log(`${tests.length} scalar and vector comparisons matched Wasm sqrt for mixed thresholds, boundary inputs, and trapping operands.`);
