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
let equalityCount = 0;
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
    let stages = Array.from({ length: 2 + next() % 7 }, () => ({
      op: next() % ops.length,
      values: Array.from({ length: lanes }, () => min + next() % range),
    }));
    if (constant) {
      stages = [{ op: 2, values: Array.from({ length: lanes }, (_, lane) => min + lane) },
        { op: 2, values: Array(lanes).fill(min) }];
    } else if (i <= 4) {
      stages = [
        { op: 0, values: Array.from({ length: lanes }, (_, lane) => lane + 7) },
        { op: 3, values: Array.from({ length: lanes }, (_, lane) => min + lane + 23) },
        { op: 2, values: Array.from({ length: lanes }, (_, lane) => max - lane - 8) },
      ];
    }
    const apply = (x, lane) => stages.reduce((value, { op, values }) => {
      const bound = values[lane];
      if (op === 0 || op === 1) return Math.max(min, Math.min(max, value + (op === 0 ? bound : -bound)));
      return op === 2 ? Math.min(value, bound) : Math.max(value, bound);
    }, x);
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
    const equal = i % 2 === 0;
    const labels = Array.from({ length: lanes }, (_, lane) => {
      const point = i === 3 ? min : i === 4 ? max : [min, max, min + range / 2, max][lane % 4];
      const label = apply(point, lane);
      if (lane % 4 !== 3) return label;
      const step = i === 3 ? -1 : 1;
      return min + (label - min + range + step) % range;
    });
    const equality = equal ? v.eq : v.ne;
    const compared = m.copyExpression(original);
    const check = swap ? equality(vector(labels), compared) : equality(compared, vector(labels));
    const folded = foldChannelThreshold(m, check);
    if (folded !== check) equalityCount++;
    if (i <= 4) assert.notEqual(folded, check);
    if (i === 3 || i === 4) {
      // An impossible label can require a final mask, but the rail never
      // needs a wrapping addition.
      const foldedText = b.emitText(folded);
      assert.match(foldedText, i === 3 ? /\.gt_[su]\b/ : /\.ge_[su]\b/);
      assert.doesNotMatch(foldedText, /\.add\b/);
    }
    const equalityName = `${name}label`;
    m.addFunction(equalityName, b.i32, b.none, [], m.v128.store(0, 1, m.i32.const(48), folded));
    m.addFunctionExport(equalityName, equalityName);
    cases.push({ name, bits, min, max, range, lanes, apply, relation, swap, bounds, predicateName,
      equal, labels, equalityName });
  }
}
assert.ok(foldedCount > 70, foldedCount);
assert.ok(thresholdCount > 100, thresholdCount);
assert.ok(equalityCount > 100, equalityCount);
assert.equal(m.validate(), 1);
const api = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
m.dispose();
for (const { name, bits, min, max, range, lanes, apply, relation, swap, bounds, predicateName,
  equal, labels, equalityName } of cases) {
  const Word = bits === 8 ? min < 0 ? Int8Array : Uint8Array : min < 0 ? Int16Array : Uint16Array;
  const input = new Word(api.memory.buffer, 0, lanes);
  const output = new Word(api.memory.buffer, 16, lanes);
  const mask = new Word(api.memory.buffer, 32, lanes);
  const labelMask = new Word(api.memory.buffer, 48, lanes);
  const filled = min < 0 ? -1 : max;
  const compare = [(a, b) => a > b, (a, b) => a <= b, (a, b) => a >= b, (a, b) => a < b][relation];
  const halfwordEdges = min < 0 ? [min, min + 1, max - 1, max, -1, 0, 1] :
    [min, min + 1, max - 1, max, range / 2 - 1, range / 2, range / 2 + 1];
  for (let i = 0; i < (bits === 8 ? 256 : 128); i++) {
    for (let j = 0; j < lanes; j++) input[j] = bits === 8 ? min + (i + j) % range :
      i < halfwordEdges.length ? halfwordEdges[(i + j) % halfwordEdges.length] : min + next() % range;
    api[name](0);
    api[predicateName](0);
    api[equalityName](0);
    for (let j = 0; j < lanes; j++) {
      const result = apply(input[j], j);
      assert.equal(output[j], result, `${name} lane ${j}`);
      const expected = swap ? compare(bounds[j], result) : compare(result, bounds[j]);
      assert.equal(mask[j], expected ? filled : 0, `${predicateName} lane ${j}`);
      assert.equal(labelMask[j], (result === labels[j]) === equal ? filled : 0, `${equalityName} lane ${j}`);
    }
  }
  const before = output.slice();
  assert.throws(() => api[name](65521), WebAssembly.RuntimeError);
  assert.deepEqual(output, before);
  const maskBefore = mask.slice();
  assert.throws(() => api[predicateName](65521), WebAssembly.RuntimeError);
  assert.deepEqual(mask, maskBefore);
  const labelBefore = labelMask.slice();
  assert.throws(() => api[equalityName](65521), WebAssembly.RuntimeError);
  assert.deepEqual(labelMask, labelBefore);
}
console.log(`${foldedCount} channel bias chains folded with exact lanes and trap behavior.`);
console.log(`${thresholdCount} channel thresholds folded with exact masks and trap behavior.`);
console.log(`${equalityCount} channel label comparisons folded with exact masks and trap behavior.`);
