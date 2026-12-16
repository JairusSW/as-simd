import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { fusePackedArithmetic } from "../lib/packed-arithmetic.js";
import { lowerNativeQ15 } from "../lib/native-q15.js";
import { ExpressionRewriter } from "../lib/visitor.js";

const splat = value => `(i32x4.splat (i32.const ${value}))`;
for (const [mode, shouldFuse] of [["normal", true], ["square", true], ["extend", true], ["bias", false],
  ["shift", false], ["unsigned", false], ["otherInput", false], ["narrow", false]]) {
  const a = "(local.get $a)", b = "(local.get $b)";
  function half(side) {
    const second = mode === "square" || (mode === "otherInput" && side === "high") ? a : b;
    const product = mode === "extend"
      ? `(i32x4.mul (i32x4.extend_${side}_i16x8_s ${a}) (i32x4.extend_${side}_i16x8_s ${second}))`
      : `(i32x4.extmul_${side}_i16x8_s ${a} ${second})`;
    const bias = side === "low" ? `(local.tee $bias ${splat(mode === "bias" ? 16383 : 16384)})` : "(local.get $bias)";
    return `(i32x4.shr_${mode === "unsigned" ? "u" : "s"} (i32x4.add ${product} ${bias}) (i32.const ${mode === "shift" ? 14 : 15}))`;
  }
  const m = binaryen.parseText(`(module (memory (export "memory") 1)
    (func (export "run") (local $a v128) (local $b v128) (local $bias v128)
      (local.set $a (v128.load (i32.const 0))) (local.set $b (v128.load (i32.const 16)))
      (v128.store (i32.const 32) (i16x8.narrow_i32x4_${mode === "narrow" ? "u" : "s"} ${half("low")} ${half("high")}))
      (v128.store (i32.const 48) (local.get $bias))))`);
  m.setFeatures(binaryen.Features.SIMD128);
  const instantiate = () => new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
  const before = instantiate();
  class Rule extends ExpressionRewriter {
    rewrite(expr) {
      return binaryen.getExpressionId(expr) === binaryen.BinaryId ? fusePackedArithmetic(m, expr) : expr;
    }
  }
  new Rule(m).run();
  assert.equal(m.emitText().includes("i16x8.q15mulr_sat_s"), shouldFuse, mode);
  assert.ok(m.validate());
  const after = instantiate();
  for (const api of [before, after]) {
    const v = new Int16Array(api.memory.buffer, 0, 16);
    v.set([-32768, -32767, -1, 0, 1, 16384, 32767, 12345, -32768, 32767, -32768, 1, 16384, -1, 32767, -72]);
    api.run();
  }
  assert.deepEqual(new Uint8Array(after.memory.buffer, 32, 32), new Uint8Array(before.memory.buffer, 32, 32));
  m.dispose();
}

const x = "(local.get $x)", y = "(local.get $y)";
const even = "(v128.const i16x8 1 0 1 0 1 0 1 0)";
const odd = "(v128.const i16x8 0 1 0 1 0 1 0 1)";
for (const [left, right, repair] of [
  [x, y, true],
  [`(v128.or ${x} ${even})`, `(v128.or ${y} ${odd})`, false],
  [`(v128.or ${x} ${even})`, `(v128.or ${y} ${even})`, true],
  [`(i16x8.shr_s ${x} (i32.const 1))`, y, false],
  [`(i16x8.shr_s ${x} (i32.const 16))`, y, true],
  [`(i16x8.extend_low_i8x16_s ${x})`, y, false],
]) {
  const m = binaryen.parseText(`(module (memory (export "memory") 1)
    (func (export "run") (local $x v128) (local $y v128)
      (local.set $x (v128.load (i32.const 0))) (local.set $y (v128.load (i32.const 16)))
      (v128.store (i32.const 32) (i16x8.q15mulr_sat_s ${left} ${right}))))`);
  m.setFeatures(binaryen.Features.SIMD128 | binaryen.Features.RelaxedSIMD);
  const instantiate = () => new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
  const before = instantiate();
  class Rule extends ExpressionRewriter {
    rewrite(expr) {
      return binaryen.getExpressionId(expr) === binaryen.BinaryId ? lowerNativeQ15(m, this.currentFunction, expr) : expr;
    }
  }
  new Rule(m).run();
  assert.ok(m.validate());
  assert.match(m.emitText(), /i16x8\.relaxed_q15mulr_s/);
  assert.equal(m.emitText().includes("i16x8.eq"), repair);
  const after = instantiate();
  for (const api of [before, after]) {
    const lanes = new Int16Array(api.memory.buffer, 0, 16);
    lanes.set([-32768, -32768, -32767, 32767, -16384, 0, 1, 16384,
      -32768, -32768, 32767, -32768, 16384, -32768, -32768, -16384]);
    api.run();
  }
  assert.deepEqual(new Int16Array(after.memory.buffer, 32, 8), new Int16Array(before.memory.buffer, 32, 8));
  m.dispose();
}
