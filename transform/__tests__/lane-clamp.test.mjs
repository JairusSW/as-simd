import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { armBitselect, fuseMaskedStore, maskedExtremum, VectorReductionRewriter } from "../lib/vector-reduction.js";

function rewrite(a, c, mask, expected) {
  const m = b.parseText(`(module (func $clamp (param v128 v128) (result v128)
    (v128.bitselect ${a} ${c} ${mask})))`);
  const original = b.getFunctionInfo(m.getFunction("clamp")).body;
  const result = new VectorReductionRewriter(m).fuseExtremum(original);
  if (expected === null) assert.equal(result, original);
  else assert.equal(b.getExpressionInfo(result).op, expected);
  const xor = `(v128.xor ${c} ${a})`;
  for (const bits of [`${xor} ${mask}`, `${mask} ${xor}`]) {
    const delta = b.parseText(`(module (func $blend (param v128 v128) (result v128)
      (v128.xor ${c} (v128.and ${bits}))))`);
    const blend = b.getFunctionInfo(delta.getFunction("blend")).body;
    const fused = maskedExtremum(delta, blend);
    if (expected === null) assert.equal(fused, blend);
    else assert.equal(b.getExpressionInfo(fused).op, expected);
    delta.dispose();
  }
  m.dispose();
}
const a = "(local.get 0)",
  c = "(local.get 1)";
for (const [wat, op] of [
  ["i8x16", "I8x16"],
  ["i16x8", "I16x8"],
  ["i32x4", "I32x4"],
]) {
  for (const pred of ["lt", "le", "gt", "ge"])
    for (const sign of ["u", "s"]) {
      const mask = `(${wat}.${pred}_${sign} ${a} ${c})`;
      const smaller = pred.startsWith("l");
      const names = ["Min", "Max"].map(
        (p) => b[p + sign.toUpperCase() + "Vec" + op],
      );
      rewrite(a, c, mask, names[smaller ? 0 : 1]);
      rewrite(c, a, mask, names[smaller ? 1 : 0]);
    }
}
const cmp = `(i16x8.lt_s ${a} ${c})`;
rewrite(a, "(local.tee 1 (local.tee 0 (v128.not (local.get 1))))", cmp, null);
rewrite(a, c, `(f32x4.lt ${a} ${c})`, null);
rewrite(a, c, `(i16x8.sub_sat_u ${a} ${c})`, null);
rewrite(a, c, `(i8x16.gt_u ${a} ${a})`, null);

// A repeated local read must still see the original value after evaluating y.
const zero = "(v128.const i32x4 0 0 0 0)";
const changed = b.parseText(`(module (func $blend (param v128 v128) (result v128)
  (v128.xor ${a} (v128.and (v128.xor ${a} (local.tee 1 (local.tee 0 ${zero})))
    (i32x4.lt_u ${a} ${c})))))`);
const original = b.getFunctionInfo(changed.getFunction("blend")).body;
assert.equal(maskedExtremum(changed, original), original);
changed.dispose();

function maskedStore(maskIndex, addr, matches) {
  const m = b.parseText(`(module (memory 1)
    (func $keep (param v128 v128 v128) (result v128)
      (local.set ${maskIndex} (i16x8.lt_s (local.get 0) (local.get 1)))
      (v128.store ${addr}
        (v128.or (v128.and (local.get ${maskIndex}) (local.get 1))
          (v128.andnot (local.get 0) (local.get ${maskIndex}))))
      (local.get ${maskIndex})))`);
  const body = b.getFunctionInfo(m.getFunction("keep")).body;
  assert.equal(fuseMaskedStore(m, body), matches);
  if (matches) {
    const {children} = b.getExpressionInfo(body);
    assert.equal(b.getExpressionInfo(b.getExpressionInfo(children[0]).value).op, b.LtSVecI16x8);
    assert.equal(b.getExpressionInfo(b.getExpressionInfo(children[1]).value).op, b.MaxSVecI16x8);
    assert.equal(b.getExpressionInfo(children[2]).index, maskIndex);
  }
  m.dispose();
}
maskedStore(2, "(i32.const 16)", true);
maskedStore(0, "(i32.const 16)", false);
maskedStore(2, "(block (result i32) (local.set 0 (local.get 1)) (i32.const 16))", false);

function armBlend(expression, expected) {
  const m = b.parseText(`(module (func $blend (param v128 v128 v128) (result v128) ${expression}))`);
  const original = b.getFunctionInfo(m.getFunction("blend")).body;
  const result = armBitselect(m, original);
  assert.equal(result !== original, expected);
  m.dispose();
}
const maskRead = "(local.get 2)";
const saveMask = "(local.tee 2 (i16x8.lt_s (local.get 0) (local.get 1)))";
armBlend(`(v128.or (v128.and ${a} ${saveMask}) (v128.andnot ${c} ${maskRead}))`, true);
armBlend(`(v128.or (v128.and ${a} ${saveMask}) (v128.andnot (local.tee 2 ${c}) ${maskRead}))`, false);
armBlend(`(v128.xor ${c} (v128.and ${maskRead} (v128.xor ${a} ${c})))`, true);
armBlend(`(v128.xor ${c} (v128.and ${maskRead} (v128.xor (local.tee 2 ${a}) ${c})))`, false);
