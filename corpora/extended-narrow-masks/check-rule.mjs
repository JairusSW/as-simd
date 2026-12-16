import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { planPackedFloatThreshold } from "../../transform/lib/compare-width.js";
import { fuseNarrowMasks } from "../../transform/lib/wrapping-narrow.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const params = b.createType([b.i32, b.i32]);
const fixtures = [];
const get = slot => m.local.get(slot, b.v128);
const load = slot => m.local.tee(slot + 2, m.v128.load(0, 1, m.local.get(slot, b.i32)), b.v128);
for (const width of [8, 16]) {
  const small = width === 8 ? m.i8x16 : m.i16x8;
  const wide = width === 8 ? m.i16x8 : m.i32x4;
  const narrow = width === 8 ? small.narrow_i16x8_s : small.narrow_i32x4_s;
  const extend = (part, signed, input) => wide[`extend_${part}_i${width}x${128 / width}_${signed ? "s" : "u"}`](input);
  const literal = values => {
    const bytes = new Uint8Array(16);
    const view = new DataView(bytes.buffer);
    values.forEach((value, lane) => {
      if (width === 8) view.setUint16(lane * 2, value, true);
      else view.setUint32(lane * 4, value, true);
    });
    return m.v128.const([...bytes]);
  };
  const register = (expr, pair) => {
    const name = "mask" + fixtures.length;
    const body = value => m.block(null, [
      m.v128.store(0, 1, m.i32.const(32), value),
      m.v128.store(0, 1, m.i32.const(48), get(2)),
      m.v128.store(0, 1, m.i32.const(64), get(3)),
    ]);
    m.addFunction(name + "Stock", params, b.none, [b.v128, b.v128], body(m.copyExpression(expr)));
    const fn = m.addFunction(name, params, b.none, [b.v128, b.v128], body(expr));
    const optimized = fuseNarrowMasks(m, expr, fn, true);
    assert.notEqual(optimized, expr, name);
    assert.doesNotMatch(b.emitText(optimized), /narrow|extend/);
    b._BinaryenFunctionSetBody(fn, body(optimized));
    for (const symbol of [name, name + "Stock"]) m.addFunctionExport(symbol, symbol);
    fixtures.push({ name, width, pair });
  };
  for (const op of ["lt_s", "le_s", "gt_s", "ge_s", "lt_u", "le_u", "gt_u", "ge_u", "eq", "ne"]) {
    const compare = wide[op];
    for (const leftSigned of [false, true]) {
      register(narrow(compare(extend("low", leftSigned, load(0)), extend("low", !leftSigned, load(1))),
        compare(extend("high", leftSigned, get(2)), extend("high", !leftSigned, get(3)))), true);
      const span = 2 ** width;
      const bounds = [-span / 2 - 1, -span / 2, -1, 0, 1, span / 2 - 1, span / 2, span - 1, span, span ** 2 - span / 2];
      const limits = offset => literal(Array.from({ length: 64 / width }, (_, lane) => bounds[(lane + offset) % bounds.length]));
      register(narrow(compare(extend("low", leftSigned, load(0)), limits(0)),
        compare(extend("high", leftSigned, get(2)), limits(64 / width))), false);
    }
  }
}
assert.ok(m.validate());
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
const bytes = new Uint8Array(api.memory.buffer);
const data = new DataView(api.memory.buffer);
for (const { name, width, pair } of fixtures) {
  const lanes = 128 / width;
  const cases = width === 8 ? 65536 : 4096;
  for (let index = 0; index < cases; index += lanes) {
    for (let lane = 0; lane < lanes; lane++) {
      const sample = index + lane;
      if (width === 8) {
        data.setUint8(lane, sample & 255);
        data.setUint8(16 + lane, sample >>> 8);
      } else {
        data.setUint16(lane * 2, Math.imul(sample, 40503), true);
        data.setUint16(16 + lane * 2, Math.imul(sample, 34211) + 32767, true);
      }
    }
    api[name + "Stock"](0, 16);
    const expected = bytes.slice(32, 80);
    api[name](0, 16);
    assert.deepEqual(bytes.slice(32, 80), expected, name);
  }
  for (const fn of [api[name], api[name + "Stock"]]) {
    assert.throws(() => fn(65535, 16), WebAssembly.RuntimeError);
    if (pair) assert.throws(() => fn(0, 65535), WebAssembly.RuntimeError);
  }
}
console.log(`${fixtures.length} packed comparison shapes matched stock Wasm, including traps and live operands.`);

const cutoffs = [-Infinity, -1e50, -32769.5, -32768, -32767.999999, -2.5, -1.00000001,
  -0.0, -1e-45, 1e-45, 1.0, 1.00000001, 32767.125, 32768, 65534.5, 65535, 65536, 1e50, Infinity, NaN];
const comparisons = {
  eq: (a, b) => a === b, ne: (a, b) => a !== b,
  lt: (a, b) => a < b, le: (a, b) => a <= b,
  gt: (a, b) => a > b, ge: (a, b) => a >= b,
};
for (const signed of [true, false]) {
  const lane = value => signed && value >= 32768 ? value - 65536 : value;
  for (const [relation, compare] of Object.entries(comparisons)) {
    const { threshold, always, never } = planPackedFloatThreshold(cutoffs, signed, relation);
    for (let bits = 0; bits < 65536; bits++) {
      const value = lane(bits);
      for (const [index, cutoff] of cutoffs.entries()) {
        const actual = (always[index] !== 0 || compare(value, lane(threshold[index]))) && never[index] === 0;
        const expected = compare(Math.fround(value), Math.fround(cutoff));
        if (actual !== expected)
          assert.fail(`${signed ? "i16" : "u16"} ${value} ${relation} f32(${cutoff}): expected ${expected}`);
      }
    }
  }
}
console.log("Every signed and unsigned halfword matched f32 comparisons at the tested cutoffs.");
