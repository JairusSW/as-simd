import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { FloatComparisons } from "../../transform/lib/float-compare.js";

const mod = new b.Module();
mod.setFeatures(b.Features.SIMD128);
mod.setMemory(1, 1, "memory");
mod.addFunctionImport("record", "env", "record", b.i32, b.i32);
const transform = new FloatComparisons(mod, { squareRoots: false, integerConversions: true, integerIntervalPairs: true });
const cases = [];
const scratch = new DataView(new ArrayBuffer(8));
for (const [op, integer, float, vector, signed] of [
  [b.ConvertSInt32ToFloat32, 32, 32, false, true],
  [b.ConvertUInt32ToFloat32, 32, 32, false, false],
  [b.ConvertSInt64ToFloat32, 64, 32, false, true],
  [b.ConvertUInt64ToFloat32, 64, 32, false, false],
  [b.ConvertSInt32ToFloat64, 32, 64, false, true],
  [b.ConvertUInt32ToFloat64, 32, 64, false, false],
  [b.ConvertSInt64ToFloat64, 64, 64, false, true],
  [b.ConvertUInt64ToFloat64, 64, 64, false, false],
  [b.ConvertSVecI32x4ToVecF32x4, 32, 32, true, true],
  [b.ConvertUVecI32x4ToVecF32x4, 32, 32, true, false],
  [b.ConvertLowSVecI32x4ToVecF64x2, 32, 64, true, true],
  [b.ConvertLowUVecI32x4ToVecF64x2, 32, 64, true, false],
]) {
  const lanes = vector ? 128 / float : 1;
  const ops = vector ? float === 32 ? mod.f32x4 : mod.f64x2 : float === 32 ? mod.f32 : mod.f64;
  const floatBits = value => {
    if (float === 32) {
      scratch.setFloat32(0, value, true);
      return BigInt(scratch.getUint32(0, true));
    }
    scratch.setFloat64(0, value, true);
    return scratch.getBigUint64(0, true);
  };
  const readFloat = bits => {
    if (float === 32) {
      scratch.setUint32(0, Number(bits), true);
      return scratch.getFloat32(0, true);
    }
    scratch.setBigUint64(0, bits, true);
    return scratch.getFloat64(0, true);
  };
  const sign = 1n << BigInt(integer - 1);
  const min = signed ? -sign : 0n, max = signed ? sign - 1n : 2n * sign - 1n;
  const thresholds = [NaN, -Infinity, Infinity, -0, 0, -0.25, 0.25, -1, 1, -1.5, 1.5, Number(min), Number(max)];
  for (const exponent of [24, 31, 32, 53, 63, 64]) {
    const raw = floatBits(2 ** exponent);
    for (let step = -2n; step <= 2n; step++) {
      const bound = readFloat(raw + step);
      thresholds.push(bound, -bound);
    }
  }
  const constant = values => {
    if (!vector) return ops.const(values[0]);
    const bytes = new Uint8Array(16);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < values.length; i++)
      if (float === 32) view.setFloat32(4 * i, values[i], true);
      else view.setFloat64(8 * i, values[i], true);
    return mod.v128.const([...bytes]);
  };
  const loaded = ptr => vector ? mod.v128.load(0, 1, ptr) :
    integer === 32 ? mod.i32.load(0, 1, ptr) : mod.i64.load(0, 1, ptr);
  const out = result => vector ? mod.v128.store(0, 1, mod.i32.const(32), result) :
    mod.i32.store(0, 1, mod.i32.const(32), result);
  for (let index = 0; index < thresholds.length; index++) {
    const values = Array.from({ length: lanes }, (_, lane) => thresholds[(index + lane * 17) % thresholds.length]);
    const anchors = values.map(value => {
      const center = Number.isFinite(value) ? BigInt(Math.trunc(value)) : 0n;
      const encoded = floatBits(value);
      const midpoints = [-1n, 1n].map(delta => {
        const neighbor = readFloat(encoded + delta);
        return Number.isFinite(neighbor) ? (BigInt(Math.trunc(neighbor)) + center) / 2n : center;
      });
      return [min, max, 0n, center, ...midpoints];
    });
    for (const compare of [ops.lt, ops.le, ops.gt, ops.ge, ops.eq, ops.ne]) {
      for (const reverse of [false, true]) {
        const name = "cast" + cases.length;
        const input = b._BinaryenUnary(mod.ptr, op, loaded(mod.call("record", [mod.i32.const(0)], b.i32)));
        const threshold = constant(values);
        const value = reverse ? compare(threshold, input) : compare(input, threshold);
        mod.addFunction(name + "Stock", b.none, b.none, [], out(mod.copyExpression(value)));
        const optimized = mod.addFunction(name, b.none, b.none, [], mod.nop());
        const replacement = transform.lower(value, optimized);
        assert.notEqual(replacement, value);
        b._BinaryenFunctionSetBody(optimized, out(replacement));
        mod.addFunctionExport(name, name);
        mod.addFunctionExport(name + "Stock", name + "Stock");
        cases.push({ name, integer, lanes, vector, anchors });
      }
    }
  }
}
for (const reuse of [false, true]) {
  const name = reuse ? "sharedCast" : "cachedCast";
  const input = mod.v128.load(0, 1, mod.call("record", [mod.i32.const(0)], b.i32));
  const loadCast = () => mod.local.get(0, b.v128);
  const lower = mod.f64x2.ge(mod.local.tee(0, mod.f64x2.convert_low_i32x4_u(input), b.v128),
    mod.f64x2.splat(mod.f64.const(0.5)));
  const upper = mod.f64x2.lt(loadCast(), mod.f64x2.splat(mod.f64.const(4096.5)));
  const pair = mod.v128.and(lower, upper);
  const body = value => {
    const store = mod.v128.store(0, 1, mod.i32.const(32), value);
    return reuse ? mod.block(null, [store, mod.v128.store(0, 1, mod.i32.const(48), loadCast())]) : store;
  };
  const original = body(pair);
  mod.addFunction(name + "Stock", b.none, b.none, [b.v128], mod.copyExpression(original));
  const func = mod.addFunction(name, b.none, b.none, [b.v128], original);
  const replacement = transform.lower(pair, func);
  assert.notEqual(replacement, pair);
  b._BinaryenFunctionSetBody(func, body(replacement));
  mod.addFunctionExport(name, name);
  mod.addFunctionExport(name + "Stock", name + "Stock");
  cases.push({
    name, integer: 32, lanes: 2, vector: true, bytes: reuse ? 32 : 16,
    anchors: [[0n, 1n, 4096n, 4097n, 4294967295n], [0n, 1n, 4096n, 4097n, 4294967295n]],
  });
}
assert.ok(mod.validate());
b.setOptimizeLevel(3);
mod.optimize();
assert.ok(mod.validate());

let calls = 0, trap = false;
const { instance: { exports: api } } = await WebAssembly.instantiate(mod.emitBinary(), {
  env: { record() { calls++; return trap ? 65535 : 0; } },
});
const view = new DataView(api.memory.buffer);
let state = 0x5f2ccfd1;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return BigInt(state);
}
for (const { name, integer, lanes, vector, bytes, anchors } of cases) {
  for (let sample = 0; sample < 40; sample++) {
    const size = bytes ?? (vector ? 16 : 4);
    for (let lane = 0; lane < (vector ? 4 : 1); lane++) {
      const anchor = anchors[lane % lanes][Math.floor(sample / 5)];
      const value = anchor !== undefined ? anchor + BigInt(sample % 5 - 2) : (next() << 32n) | next();
      if (integer === 32) view.setUint32(4 * lane, Number(BigInt.asUintN(32, value)), true);
      else view.setBigUint64(8 * lane, BigInt.asUintN(64, value), true);
    }
    const read = name => {
      calls = 0;
      api[name]();
      assert.equal(calls, 1, name);
      return new Uint8Array(api.memory.buffer, 32, size).slice();
    };
    assert.deepEqual(read(name), read(name + "Stock"), `${name} sample ${sample}`);
  }
  calls = 0;
  trap = true;
  assert.throws(api[name], WebAssembly.RuntimeError);
  assert.equal(calls, 1);
  trap = false;
}
console.log(`${cases.length} comparisons matched Wasm integer-to-float conversions and preserved trapping reads.`);
