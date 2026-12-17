import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { foldChannelClippedBias } from "../lib/saturated-bias.js";
import { foldChannelThreshold } from "../lib/saturated-threshold.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
let seed = 0x82d49e32;
function next() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
}
const cases = [];
let foldedCount = 0;
let thresholdCount = 0;
for (const bits of [8, 16]) for (const signed of [false, true]) {
  const min = signed ? -(2 ** (bits - 1)) : 0;
  const range = 2 ** bits;
  const max = min + range - 1;
  const lanes = 128 / bits;
  const v = bits === 8 ? m.i8x16 : m.i16x8;
  const ops = signed ? [v.add_saturate_s, v.sub_saturate_s, v.min_s, v.max_s] :
    [v.add_saturate_u, v.sub_saturate_u, v.min_u, v.max_u];
  const comparisons = signed ? [v.gt_s, v.le_s, v.ge_s, v.lt_s] : [v.gt_u, v.le_u, v.ge_u, v.lt_u];
  const vector = values => m.v128.const(bits === 8 ? values.map(x => x & 255) :
    values.flatMap(x => [x & 255, (x >> 8) & 255]));
  for (let i = 0; i < 32; i++) {
    const name = `case${cases.length}`;
    // This case collapses to a constant but must still perform a trapping load.
    const constant = i === 0;
    const stages = constant ? [{ op: 2, values: Array.from({ length: lanes }, (_, lane) => min + lane) },
      { op: 2, values: Array(lanes).fill(min) }] : Array.from({ length: 2 + next() % 7 }, () => ({
      op: next() % ops.length,
      values: Array.from({ length: lanes }, () => min + next() % range),
    }));
    const load = m.v128.load(0, 1, m.local.get(0, b.i32));
    const original = stages.reduce((value, { op, values }) => ops[op](value, vector(values)), load);
    const optimized = foldChannelClippedBias(m, original);
    if (optimized !== original) foldedCount++;
    if (constant) assert.notEqual(optimized, original);
    m.addFunction(name, b.i32, b.none, [], m.v128.store(0, 1, m.i32.const(16), optimized));
    m.addFunctionExport(name, name);
    const relation = next() % comparisons.length;
    const swap = !!(next() & 1);
    const bounds = Array.from({ length: lanes }, () => min + next() % range);
    const threshold = swap ? comparisons[relation](vector(bounds), m.copyExpression(original)) :
      comparisons[relation](m.copyExpression(original), vector(bounds));
    const predicate = foldChannelThreshold(m, threshold);
    if (predicate !== threshold) thresholdCount++;
    if (constant) assert.notEqual(predicate, threshold);
    const predicateName = `${name}mask`;
    m.addFunction(predicateName, b.i32, b.none, [], m.v128.store(0, 1, m.i32.const(32), predicate));
    m.addFunctionExport(predicateName, predicateName);
    cases.push({ name, bits, min, max, range, lanes, stages, relation, swap, bounds, predicateName });
  }
}
assert.ok(foldedCount > 70, foldedCount);
assert.ok(thresholdCount > 100, thresholdCount);
assert.equal(m.validate(), 1);
const api = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
m.dispose();
for (const { name, bits, min, max, range, lanes, stages, relation, swap, bounds, predicateName } of cases) {
  const Word = bits === 8 ? min < 0 ? Int8Array : Uint8Array : min < 0 ? Int16Array : Uint16Array;
  const input = new Word(api.memory.buffer, 0, lanes);
  const output = new Word(api.memory.buffer, 16, lanes);
  const mask = new Word(api.memory.buffer, 32, lanes);
  const filled = min < 0 ? -1 : max;
  const compare = [(a, b) => a > b, (a, b) => a <= b, (a, b) => a >= b, (a, b) => a < b][relation];
  const clip = value => Math.max(min, Math.min(max, value));
  for (let i = 0; i < 128; i++) {
    for (let j = 0; j < lanes; j++) input[j] = i < 4 ? [min, min + 1, max - 1, max][(i + j) % 4] : min + next() % range;
    api[name](0);
    api[predicateName](0);
    for (let j = 0; j < lanes; j++) {
      const result = stages.reduce((value, { op, values }) => {
        const bound = values[j];
        return op === 0 ? clip(value + bound) : op === 1 ? clip(value - bound) :
          op === 2 ? Math.min(value, bound) : Math.max(value, bound);
      }, input[j]);
      assert.equal(output[j], result, `${name} lane ${j}`);
      const expected = swap ? compare(bounds[j], result) : compare(result, bounds[j]);
      assert.equal(mask[j], expected ? filled : 0, `${predicateName} lane ${j}`);
    }
  }
  const before = output.slice();
  assert.throws(() => api[name](65521), WebAssembly.RuntimeError);
  assert.deepEqual(output, before);
  const maskBefore = mask.slice();
  assert.throws(() => api[predicateName](65521), WebAssembly.RuntimeError);
  assert.deepEqual(mask, maskBefore);
}
console.log(`${foldedCount} channel bias chains folded with exact lanes and trap behavior.`);
console.log(`${thresholdCount} channel thresholds folded with exact masks and trap behavior.`);
