import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { FloatComparisons } from "../../transform/lib/float-compare.js";

const module = new b.Module();
module.setFeatures(b.Features.SIMD128);
module.setMemory(1, 1, "memory");
module.addFunctionImport("record", "env", "record", b.i32, b.i32);
const pass = new FloatComparisons(module, { squareRoots: false, ranges: true });
const tests = [];
const word = new DataView(new ArrayBuffer(8));
function bitsOf(value, width) {
  if (width === 32) {
    word.setFloat32(0, value, true);
    return BigInt(word.getUint32(0, true));
  }
  word.setFloat64(0, value, true);
  return word.getBigUint64(0, true);
}

for (const width of [32, 64]) {
  const sign = 1n << BigInt(width - 1);
  const inf = bitsOf(Infinity, width);
  for (const vector of [false, true]) {
    const lanes = vector ? 128 / width : 1;
    const ops = vector ? width === 32 ? module.f32x4 : module.f64x2 : width === 32 ? module.f32 : module.f64;
    const type = vector ? b.v128 : width === 32 ? b.f32 : b.f64;
    const constant = values => {
      if (!vector) return ops.const(values[0]);
      const bytes = new Uint8Array(16);
      const view = new DataView(bytes.buffer);
      for (let lane = 0; lane < lanes; lane++) {
        if (width === 32) view.setFloat32(lane * 4, values[lane], true);
        else view.setFloat64(lane * 8, values[lane], true);
      }
      return module.v128.const([...bytes]);
    };
    const ranges = [
      [0.25, 4, true], [-8, -1, true], [1, Infinity, true], [-Infinity, -1, true],
      [-2, 2, "symmetric"], [-Infinity, Infinity, "symmetric"], [-0, 0, "symmetric"],
      [0, 4, "positive"], [-8, -0, "negative"],
      [-1, 2, false], [2, 1, false], [NaN, 1, false],
    ];
    for (const [lo, hi, kind] of ranges) {
      for (const lowerStrict of [false, true]) {
        for (const upperStrict of [false, true]) {
          for (const reverse of [false, true]) {
            for (const reorder of [false, true]) {
              const name = `range${tests.length}`;
              const low = Array.from({ length: lanes }, (_, i) =>
                kind === true && i % 2 ? -hi / 2 : lo);
              const high = Array.from({ length: lanes }, (_, i) =>
                kind === true && i % 2 ? -lo / 2 : hi);
              const ptr = module.call("record", [module.i32.const(0)], b.i32);
              const input = vector ? module.v128.load(0, 1, ptr) : ops.load(0, 1, ptr);
              const a = module.local.tee(0, input, type), c = module.local.get(0, type);
              const lowerInput = reorder ? c : a, upperInput = reorder ? a : c;
              const lower = (reverse ? lowerStrict ? ops.lt : ops.le : lowerStrict ? ops.gt : ops.ge)(
                ...(reverse ? [constant(low), lowerInput] : [lowerInput, constant(low)]),
              );
              const upper = (reverse ? upperStrict ? ops.gt : ops.ge : upperStrict ? ops.lt : ops.le)(
                ...(reverse ? [constant(high), upperInput] : [upperInput, constant(high)]),
              );
              const left = reorder ? upper : lower, right = reorder ? lower : upper;
              const flagLocal = !vector && reverse && reorder;
              const flagTee = !vector && !reverse && reorder;
              const flag = () => module.local.get(1, b.i32);
              const expression = vector ? module.v128.and(left, right) : flagLocal ? module.select(flag(), right, flag()) :
                flagTee ? module.if(module.local.tee(1, left, b.i32), right, flag()) :
                  reverse ? module.if(left, right, module.i32.const(0)) : module.i32.and(left, right);
              const keepFlag = flagTee && lowerStrict !== upperStrict;
              const out = value => vector ? module.v128.store(0, 1, module.i32.const(32), value) :
                module.i32.store(0, 1, module.i32.const(32), keepFlag ?
                  module.i32.or(value, module.i32.shl(flag(), module.i32.const(1))) : value);
              const locals = flagLocal || flagTee ? [type, b.i32] : [type];
              const body = flagLocal ? module.block(null, [module.local.set(1, left), out(expression)]) : out(expression);
              module.addFunction(name + "Stock", b.none, b.none, locals, module.copyExpression(body));
              const func = module.addFunction(name, b.none, b.none, locals, body);
              const folded = flagLocal ? body : pass.lower(expression, func);
              const transformed = flagLocal ? pass.lowerRangeBlock(body) !== 0 : folded !== expression;
              const shouldFold = kind === true ||
                (kind === "symmetric" && lowerStrict === upperStrict && (lo !== 0 || !lowerStrict)) ||
                (kind === "positive" && lowerStrict) || (kind === "negative" && upperStrict);
              assert.equal(transformed, shouldFold, `${width} ${lo} ${hi} ${lowerStrict} ${upperStrict}`);
              b._BinaryenFunctionSetBody(func, flagLocal ? folded : out(folded));
              module.addFunctionExport(name, name);
              module.addFunctionExport(name + "Stock", name + "Stock");
              tests.push({ name, width, lanes, low, high, sign, inf, folded: shouldFold });
            }
          }
        }
      }
    }
  }
}
assert.ok(module.validate());
b.setOptimizeLevel(3);
module.optimize();
assert.ok(module.validate());
let calls = 0, trapped = false;
const { instance: { exports: api } } = await WebAssembly.instantiate(module.emitBinary(), {
  env: { record() { calls++; return trapped ? 65535 : 0; } },
});
const view = new DataView(api.memory.buffer);
let state = 0xe8411342;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return BigInt(state);
}
let checked = 0;
for (const { name, width, lanes, low, high, sign, inf, folded } of tests) {
  if (folded) checked++;
  for (let sample = 0; sample < 32; sample++) {
    for (let lane = 0; lane < lanes; lane++) {
      const lo = bitsOf(low[lane], width), hi = bitsOf(high[lane], width);
      const edges = [0n, sign, 1n, sign | 1n, inf, sign | inf, inf + 1n, sign | (inf + 1n),
        lo - 1n, lo, lo + 1n, hi - 1n, hi, hi + 1n];
      const input = edges[sample] ?? (width === 32 ? next() : (next() << 32n) | next());
      if (width === 32) view.setUint32(lane * 4, Number(BigInt.asUintN(32, input)), true);
      else view.setBigUint64(lane * 8, BigInt.asUintN(64, input), true);
    }
    const size = lanes === 1 ? 4 : 16;
    const result = name => {
      calls = 0;
      api[name]();
      assert.equal(calls, 1, name);
      return new Uint8Array(api.memory.buffer, 32, size).slice();
    };
    assert.deepEqual(result(name), result(name + "Stock"), `${name} sample ${sample}`);
  }
  trapped = true;
  calls = 0;
  assert.throws(api[name], WebAssembly.RuntimeError);
  assert.equal(calls, 1);
  trapped = false;
}
console.log(`${tests.length} Wasm comparisons matched stock output and trap behavior. ${checked} ranges fused.`);
