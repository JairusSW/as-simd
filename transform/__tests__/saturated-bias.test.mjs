import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { FunctionDeclaration, Parser } from "assemblyscript/dist/assemblyscript.js";
import { foldSaturatedBias, laneValue, saturatedBias } from "../lib/saturated-bias.js";
import { fuseWordBiasMaps } from "../lib/word-bias-map.js";
import { biasMeter } from "../lib/word-bias-meter.js";
import { wordLanes } from "../lib/word-lanes.js";

function check(bits, signed, offsets, inputs) {
  const min = signed ? -(2 ** (bits - 1)) : 0;
  const max = 2 ** bits + min - 1;
  const clip = value => Math.min(max, Math.max(min, value));
  const plan = saturatedBias(bits, signed, offsets);
  if (!plan) return;
  const original = offsets.toReversed();
  for (const input of inputs) {
    const expected = original.reduce((value, offset) => clip(value + offset), input);
    let actual = input;
    if ("constant" in plan) actual = plan.constant;
    else for (const { op, value } of plan.steps) {
      switch (op) {
        case "add_sat": actual = clip(actual + value); break;
        case "sub_sat": actual = clip(actual - value); break;
        case "min": actual = Math.min(actual, value); break;
        case "max": actual = Math.max(actual, value); break;
        case "add": actual = laneValue(bits, signed, actual + value); break;
      }
    }
    assert.equal(actual, expected, `${bits} ${signed} ${offsets} for ${input}`);
  }
}
const bytes = Array.from({ length: 256 }, (_, i) => i);
for (const signed of [false, true]) {
  const min = signed ? -128 : 0, max = min + 255;
  const limit = signed ? 128 : 255;
  for (let first = -limit; first <= limit; ++first) for (let second = -limit; second <= limit; ++second) {
    const points = [min, max, min - first, max - first, min - first - second, max - first - second];
    const inputs = points.flatMap(x => [x - 1, x, x + 1]).filter(x => x >= min && x <= max);
    check(8, signed, [second, first], inputs);
  }
  for (const offsets of [[-4, 12, -32, 24], [100, -110, 100, -110], [120, -128, -128, 7], [127, 127, 127]])
    check(8, signed, offsets, bytes.map(value => value + min));
}
for (const offsets of [[-7000, -12000, -20000], [-2000, 12000, -16000, 6000], [-32768, 32768, 12000]])
  check(16, true, offsets, Array.from({ length: 65536 }, (_, i) => i - 32768));

const module = b.parseText(`(module (memory 1)
  (func $constant (param i32) (result v128)
    (i8x16.add_sat_u
      (i8x16.add_sat_u (v128.load (local.get 0)) (i8x16.splat (i32.const 200)))
      (i8x16.splat (i32.const 200)))))`);
const expr = b.getFunctionInfo(module.getFunction("constant")).body;
const folded = b.getExpressionInfo(foldSaturatedBias(module, expr));
assert.equal(folded.id, b.BlockId);
assert.equal(b.getExpressionId(folded.children[0]), b.DropId);
assert.equal(b.getExpressionId(b.getExpressionInfo(folded.children[0]).value), b.LoadId);
module.dispose();

function parse(source) {
  const parser = new Parser();
  parser.parseFile(source, "test.ts", true);
  return parser.sources[0].statements;
}
const method = call => wordLanes.get(call.expression.expression?.text + "." + call.expression.property?.text)?.[0];
function pass(output, input, bias) {
  return `for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(${output} + offset, i8x16.add_sat_u(v128.load(${input} + offset), i8x16.splat(${bias})));
  }`;
}
for (const [output, input, expected] of [
  ["dst", "dst", true],
  ["other", "dst", false],
  ["dst", "src", false],
]) {
  const [fn] = parse(`function run(dst: usize, src: usize, other: usize, blocks: u32): void {
    ${pass("dst", "src", 24)}
    ${pass(output, input, 16)}
  }`);
  assert.ok(fn instanceof FunctionDeclaration);
  const original = fn.body.statements.slice();
  const definitions = [];
  fuseWordBiasMaps(fn, "__testWords", definitions, text => parse(text)[0], method, 4);
  assert.equal(definitions.length, Number(expected));
  if (expected) assert.deepEqual(fn.body.statements[0].ifTrue.statements, original);
  else assert.deepEqual(fn.body.statements, original);
}

for (const [test, offsets, bits, signed, expected] of [
  [`i8x16.ge_u(i8x16.splat(32), INPUT)`, [-32], 8, false,
    { type: "u8", equal: false, bound: 64, invert: true, source: true }],
  [`i16x8.eq(INPUT, i16x8.splat(-32768))`, [-7000], 16, true,
    { type: "i16", equal: false, bound: -25768, invert: true, source: true }],
  [`i16x8.ne(INPUT, i16x8.splat(100))`, [24], 16, true,
    { type: "i16", equal: true, bound: 76, invert: true, source: true }],
  [`i8x16.gt_u(INPUT, i8x16.splat(-6))`, [-240], 8, false, { constant: false }],
  [`i8x16.ge_u(INPUT, i8x16.splat(0))`, [200, 200], 8, false, { constant: true }],
  [`i16x8.gt_u(INPUT, i16x8.splat(22))`, [7000], 16, true,
    { type: "u16", equal: false, bound: 22, invert: false, source: false }],
]) {
  const ns = bits === 8 ? "i8x16" : "i16x8";
  const [seed, loop] = parse(`let count: u32 = 0;
    for (let i: u32 = 0; i < blocks; ++i)
      count += popcnt(${ns}.bitmask(${test.replace("INPUT", "v128.load(dst + (usize(i) << 4))")}));`);
  const result = biasMeter(seed, loop, { bits, signed, dst: "dst", blocks: "blocks" }, offsets, method,
    expr => expr.left?.text, "source");
  assert.deepEqual(result?.predicate, expected, test);
}

const [meterMap] = parse(`function run(dst: usize, src: usize, blocks: u32): u32 {
  ${pass("dst", "src", 16)}
  ${pass("dst", "dst", 32)}
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i)
    count += popcnt(i8x16.bitmask(i8x16.gt_u(v128.load(dst + (usize(i) << 4)), i8x16.splat(-56))));
  return count;
}`);
const originalPasses = meterMap.body.statements.slice();
const meterDefinitions = [];
fuseWordBiasMaps(meterMap, "__testWords", meterDefinitions, text => parse(text)[0], method, 4, "source");
assert.equal(meterDefinitions.length, 1);
assert.match(meterDefinitions[0], /meterPair<u8, i32, i32>\(lo0, hi0, u64\(0x9898989898989898\)\)/);
assert.equal(meterMap.body.statements[0], originalPasses[2]);
assert.deepEqual(meterMap.body.statements[1].statements[1].ifFalse.statements,
  [originalPasses[0], originalPasses[1], originalPasses[3]]);
