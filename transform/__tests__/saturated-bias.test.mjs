import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { foldSaturatedBias, laneValue, saturatedBias } from "../lib/saturated-bias.js";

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
