import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { LaneComparisons } from "../lib/vector-range.js";

const shift = "(i16x8.shl (v128.and (local.get $input) (i16x8.splat (i32.const 1023))) (i32.const 4))";
const bounds = "(i16x8.splat (i32.const 16256))";

function check(setup, input, bound, expected, relation = "gt_u", reversed = false) {
  const args = reversed ? [bound, input] : [input, bound];
  const m = b.parseText(`(module
    (memory (export "memory") 1)
    (func (export "check") (param $overwrite i32) (local $input v128) (local $value v128)
      (local.set $input (v128.load (i32.const 0)))
      ${setup}
      (v128.store (i32.const 16) (i16x8.${relation} ${args.join(" ")}))))`);
  m.setFeatures(b.Features.SIMD128);
  const instantiate = () => new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
  const plain = instantiate();
  const rewriter = new LaneComparisons(m);
  rewriter.run();
  assert.equal(rewriter.rewrites, expected ? 1 : 0);
  if (expected) assert.match(m.emitText(), new RegExp(`i16x8\\.${expected}\\b`));
  assert.equal(m.validate(), 1);
  const rewritten = instantiate();
  for (const overwrite of [0, 1]) for (let start = 0; start < 65536; start += 8) {
    for (const version of [plain, rewritten]) {
      const memory = new Uint16Array(version.memory.buffer, 0, 16);
      for (let i = 0; i < 8; ++i) memory[i] = start + i;
      version.check(overwrite);
    }
    assert.deepEqual(new Uint16Array(rewritten.memory.buffer, 16, 8), new Uint16Array(plain.memory.buffer, 16, 8));
  }
  m.dispose();
}

check(`(local.set $value ${shift})`, "(local.get $value)", bounds, "gt_s");
check(`(if (local.get $overwrite) (then (local.set $value ${shift})))`, "(local.get $value)", bounds, "gt_s");
check(`(local.set $value ${shift}) (if (local.get $overwrite) (then (local.set $value (local.get $input))))`,
  "(local.get $value)", bounds, null);
check("", "(i16x8.shr_u (local.get $input) (i32.const 16))", bounds, null);
check("", "(i16x8.shr_u (local.get $input) (i32.const 17))", bounds, "gt_s");
check("", "(v128.load8x8_u (i32.const 0))", bounds, "gt_s");
check("", "(v128.or (local.get $input) (i16x8.splat (i32.const 32768)))",
  "(i16x8.splat (i32.const 48000))", "gt_s");
for (const [relation, bound, expected] of [
  ["lt_u", 32768, "ge_s"], ["le_u", 32767, "ge_s"], ["gt_u", 32767, "lt_s"], ["ge_u", 32768, "lt_s"],
]) {
  const literal = `(i16x8.splat (i32.const ${bound}))`;
  check("", "(local.get $input)", literal, expected, relation);
  const reversed = { lt_u: "gt_u", le_u: "ge_u", gt_u: "lt_u", ge_u: "le_u" }[relation];
  check("", "(local.get $input)", literal, expected, reversed, true);
}
console.log("bounded lane comparisons passed all halfword inputs");
