import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { foldSaturatedThreshold, saturatedThreshold, translateSaturatedThreshold } from "../lib/saturated-threshold.js";

// For monotone predicates, checking both endpoints and both sides of the
// adjusted boundary covers every input. Sweep all byte cutoffs and biases.
for (const signed of [false, true]) {
  const first = signed ? -128 : 0, last = first + 255;
  for (const above of [false, true]) for (const subtract of [false, true]) {
    const compare = above ? (x, y) => x > y : (x, y) => x >= y;
    for (let cutoff = first; cutoff <= last; cutoff++) for (let bias = first; bias <= last; bias++) {
      const translated = translateSaturatedThreshold(8, signed, above, cutoff, bias, subtract);
      if (translated === undefined) continue;
      const boundary = translated + Number(above);
      for (const input of [first, boundary - 1, boundary, last]) {
        const changed = Math.min(last, Math.max(first, input + (subtract ? -bias : bias)));
        assert.equal(compare(input, translated), compare(changed, cutoff));
      }
    }
  }
}

const splat = value => `(i8x16.splat (i32.const ${value}))`;
const lane = "(local.get 0)";
const raised = `(i8x16.add_sat_u ${lane} ${splat(24)})`;
for (const [expression, folds] of [
  [`(i8x16.gt_u ${raised} ${splat(200)})`, true],
  [`(i8x16.le_u ${raised} ${splat(20)})`, false],
  [`(i8x16.gt_u ${raised} ${splat(255)})`, false],
  [`(i8x16.eq ${raised} ${splat(255)})`, true],
  [`(i8x16.ne ${splat(255)} ${raised})`, true],
  [`(i8x16.eq ${raised} ${splat(120)})`, false],
  [`(i8x16.gt_s ${raised} ${splat(100)})`, false],
  [`(i8x16.gt_u (i8x16.sub_sat_u ${splat(120)} ${lane}) ${splat(10)})`, false],
]) {
  const wasm = b.parseText(`(module (func $gate (param v128) (result v128) ${expression}))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("gate"));
  assert.equal(foldSaturatedThreshold(wasm, body) !== body, folds, expression);
  wasm.dispose();
}

const module = b.parseText(`(module (memory 1)
  (func $render (param i32) (result v128)
    (i8x16.sub_sat_u (v128.load (local.get 0)) ${splat(32)}))
  (func $gate (param i32) (result v128)
    (i8x16.ge_u ${splat(32)} (v128.load (local.get 0)))))`);
const render = b.getFunctionInfo(module.getFunction("render")).body;
const gate = b.getFunctionInfo(module.getFunction("gate")).body;
const plan = saturatedThreshold(module, gate, render);
assert.equal(plan.cutoff, 64);
assert.equal(plan.greater, false);
assert.equal(b.getExpressionId(plan.input), b.LoadId);
assert.equal(saturatedThreshold(module, gate, gate), undefined);
module.dispose();
