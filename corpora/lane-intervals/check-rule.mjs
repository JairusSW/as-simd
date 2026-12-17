import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseExposedIntervals, fuseLaneIntervals } from "../../transform/lib/lane-intervals.js";

{
  const scope = new b.Module();
  const branch = scope.if(scope.local.get(0, b.i32), scope.nop(), scope.unreachable());
  assert.equal(fuseLaneIntervals(scope, branch), branch);
  scope.dispose();
}

{
  const scope = new b.Module();
  const params = b.createType([b.i32, b.i32]);
  const get = index => scope.local.get(index, b.i32);
  const constant = value => scope.i32.const(value);
  const add = (name, upperInput) => scope.addFunction(name, params, b.i32, [b.i32, b.i32],
    scope.block(null, [
      scope.local.set(2, constant(12)),
      scope.local.set(3, constant(20)),
      scope.i32.and(scope.i32.ge_u(get(0), get(2)), scope.i32.lt_u(get(upperInput), get(3))),
    ], b.i32));
  const separate = add("separateInputs", 1);
  add("sameInput", 0);
  scope.addFunctionExport("separateInputs", "separateInputs");
  scope.addFunctionExport("sameInput", "sameInput");
  const body = func => b.getFunctionInfo(func).body;
  const before = body(separate);
  const stock = scope.emitBinary();
  assert.equal(fuseExposedIntervals(scope, false, ["vacuum"], false), 0);
  assert.deepEqual(scope.emitBinary(), stock);
  assert.equal(fuseExposedIntervals(scope, false, ["vacuum"]), 1);
  assert.equal(body(separate), before, "a function without fusion retains its original body");
  assert.doesNotMatch(scope.emitText(), /as-simd\.interval-probe/);
  assert.ok(scope.validate());
  const expected = (await WebAssembly.instantiate(stock)).instance.exports;
  const actual = (await WebAssembly.instantiate(scope.emitBinary())).instance.exports;
  for (const first of [0, 11, 12, 19, 20, -1])
    for (const second of [0, 19, 20, -1]) {
      assert.equal(actual.separateInputs(first, second), expected.separateInputs(first, second));
      assert.equal(actual.sameInput(first, second), expected.sameInput(first, second));
    }
  scope.dispose();
}

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
m.addFunctionImport("record", "env", "record", b.i32, b.i32);
const fixtures = [];
const load = () => m.call("record", [m.i32.const(0)], b.i32);
const binary = (op, lhs, rhs) => b._BinaryenBinary(m.ptr, op, lhs, rhs);
for (const { width, vector, signed, unsigned, eq } of [
  { width: 8, vector: true, signed: [b.LtSVecI8x16,b.LeSVecI8x16,b.GtSVecI8x16,b.GeSVecI8x16],
    unsigned: [b.LtUVecI8x16,b.LeUVecI8x16,b.GtUVecI8x16,b.GeUVecI8x16], eq: b.EqVecI8x16 },
  { width: 16, vector: true, signed: [b.LtSVecI16x8,b.LeSVecI16x8,b.GtSVecI16x8,b.GeSVecI16x8],
    unsigned: [b.LtUVecI16x8,b.LeUVecI16x8,b.GtUVecI16x8,b.GeUVecI16x8], eq: b.EqVecI16x8 },
  { width: 32, vector: true, signed: [b.LtSVecI32x4,b.LeSVecI32x4,b.GtSVecI32x4,b.GeSVecI32x4],
    unsigned: [b.LtUVecI32x4,b.LeUVecI32x4,b.GtUVecI32x4,b.GeUVecI32x4], eq: b.EqVecI32x4 },
  { width: 64, vector: true, signed: [b.LtSVecI64x2,b.LeSVecI64x2,b.GtSVecI64x2,b.GeSVecI64x2], eq: b.EqVecI64x2 },
  { width: 32, vector: false, signed: [b.LtSInt32,b.LeSInt32,b.GtSInt32,b.GeSInt32],
    unsigned: [b.LtUInt32,b.LeUInt32,b.GtUInt32,b.GeUInt32], eq: b.EqInt32 },
  { width: 64, vector: false, signed: [b.LtSInt64,b.LeSInt64,b.GtSInt64,b.GeSInt64],
    unsigned: [b.LtUInt64,b.LeUInt64,b.GtUInt64,b.GeUInt64], eq: b.EqInt64 },
]) {
  const sign = 1n << BigInt(width - 1), maximum = 2n * sign - 1n;
  const lanes = vector ? 128 / width : 1;
  const type = vector ? b.v128 : width === 32 ? b.i32 : b.i64;
  const imm = constants => {
    if (!vector) return width === 32 ? m.i32.const(Number(BigInt.asIntN(width, constants[0]))) :
      m.i64.const(BigInt.asIntN(width, constants[0]));
    const bytes = new Uint8Array(16);
    const view = new DataView(bytes.buffer);
    for (const [lane, raw] of constants.entries()) {
      const value = BigInt.asUintN(width, raw), offset = lane * width / 8;
      if (width === 64) view.setBigUint64(offset, value, true);
      else if (width === 32) view.setUint32(offset, Number(value), true);
      else if (width === 16) view.setUint16(offset, Number(value), true);
      else view.setUint8(offset, Number(value));
    }
    return m.v128.const([...bytes]);
  };
  const patterns = [
    [signed, signed, 3, 1, -7n, 13n, false, true],
    [signed, signed, 1, 3, -8n, 12n, true, true],
    [signed, signed, 2, 0, -51n, 11n, false, true],
    [signed, signed, 2, 0, 7n, -7n, false, true],
    [signed, signed, 3, 1, -sign, sign - 1n, false, true],
    [null, null, 0, 0, 0n, maximum, true, true],
    [null, null, 0, 0, 1n, 4n, true, false],
    [null, null, 0, 0, -1n, -1n, false, true],
  ];
  if (unsigned) patterns.push(
    [signed, unsigned, 3, 3, -8n, maximum - 3n, false, true],
    [signed, unsigned, 3, 1, -8n, 3n, false, true],
    [signed, unsigned, 1, 1, -10n, 5n, true, false],
    [signed, unsigned, 1, 3, -10n, maximum - 8n, true, true],
    [unsigned, unsigned, 0, 2, 11n, 26n, true, true],
  );
  for (const [lops, rops, lr, rr, lo, hi, union, shouldFuse] of patterns) {
    const varying = shouldFuse && lops && rops && hi !== sign - 1n && hi !== maximum - 3n;
    const low = Array.from({ length: lanes }, (_, i) => lo + (varying ? BigInt(i % 3) : 0n));
    const high = Array.from({ length: lanes }, (_, i) => hi - (varying ? BigInt(i % 3) : 0n));
    for (const reverse of [false, true]) {
      for (const widen of vector && width === 32 ? [
        null, m.i64x2.extend_low_i32x4_s, m.i64x2.extend_high_i32x4_s,
        m.i64x2.extend_low_i32x4_u, m.i64x2.extend_high_i32x4_u,
      ] : [null]) {
        const name = "interval" + fixtures.length;
        const value = vector ? m.v128.load(0, 1, load()) :
          width === 32 ? m.i32.load(0, 1, load()) : m.i64.load(0, 1, load());
        const first = m.local.tee(0, value, type), second = m.local.get(0, type);
        const make = (ops, rel, variable, cutoff) => reverse
          ? binary(ops ? ops[rel ^ 2] : eq, imm(cutoff), variable)
          : binary(ops ? ops[rel] : eq, variable, imm(cutoff));
        let left = make(lops, lr, first, low), right = make(rops, rr, second, high);
        if (widen) {
          left = widen(left);
          right = widen(right);
        }
        const join = vector ? union ? m.v128.or : m.v128.and : union ? m.i32.or : m.i32.and;
        const pair = join(left, right);
        const fused = fuseLaneIntervals(m, pair);
        assert.equal(fused !== pair, shouldFuse, `${width} ${vector} ${lo} ${hi} ${union}`);
        const out = x => vector ? m.v128.store(0, 1, m.i32.const(32), x) : m.i32.store(0, 1, m.i32.const(32), x);
        m.addFunction(name + "Stock", b.none, b.none, [type], out(m.copyExpression(pair)));
        m.addFunction(name, b.none, b.none, [type], out(fused));
        m.addFunctionExport(name, name);
        m.addFunctionExport(name + "Stock", name + "Stock");
        fixtures.push({ name, width, vector, low, high, sign, maximum });
      }
    }
  }
}

assert.ok(m.validate());
b.setOptimizeLevel(3);
m.optimize();
assert.ok(m.validate());
let calls = 0, trapped = false;
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary(), {
  env: { record() { calls++; return trapped ? 65535 : 0; } },
});
const data = new DataView(api.memory.buffer);
let state = 0x2cc49dd3;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return BigInt(state);
}
for (const { name, width, vector, low, high, sign, maximum } of fixtures) {
  for (let i = 0; i < (width === 8 ? 256 : 40); i++) {
    for (let lane = 0; lane < low.length; lane++) {
      const edges = [0n, sign, sign - 1n, sign + 1n, maximum,
        low[lane] - 1n, low[lane], low[lane] + 1n, high[lane] - 1n, high[lane], high[lane] + 1n];
      const value = width === 8 ? BigInt((i + lane * 11) & 255) :
        edges[i] ?? BigInt.asUintN(width, (next() << 32n) | next());
      const offset = lane * width / 8;
      if (width === 64) data.setBigUint64(offset, BigInt.asUintN(64, value), true);
      else if (width === 32) data.setUint32(offset, Number(BigInt.asUintN(32, value)), true);
      else if (width === 16) data.setUint16(offset, Number(BigInt.asUintN(16, value)), true);
      else data.setUint8(offset, Number(BigInt.asUintN(8, value)));
    }
    const output = exportName => {
      calls = 0;
      api[exportName]();
      assert.equal(calls, 1, exportName);
      return new Uint8Array(api.memory.buffer, 32, vector ? 16 : 4).slice();
    };
    assert.deepEqual(output(name), output(name + "Stock"), name);
  }
  trapped = true;
  calls = 0;
  assert.throws(api[name], WebAssembly.RuntimeError);
  assert.equal(calls, 1);
  trapped = false;
}
console.log(`${fixtures.length} scalar and SIMD interval tests matched stock Wasm, including wrapping bounds and trapping inputs.`);
