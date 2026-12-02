import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { mixedLaneStore } from "../lib/mixed-lanes.js";

process.env.AS_SIMD_TARGET = "x64";
process.env.AS_SIMD_ENGINE = "jsc";
const k = "(v128.const i64x2 729631897 628294729)";
let expression = "(v128.load (local.get $src))";
for (let i = 0; i < 4; i++)
  expression = `(i64x2.mul (v128.xor (local.tee $word ${expression}) (i64x2.shr_s (local.get $word) (i32.const 71))) ${k})`;
const body = `(v128.store offset=1 (local.get $dst) ${expression})`;
const wat = `(module (memory (export "memory") 1)
  (func $kernel (export "kernel") (param $dst i32) (param $src i32) (local $word v128)
    ${body} (v128.store offset=24 (local.get $dst) (local.get $word))))`;
async function build(active) {
  const m = b.parseText(wat);
  m.setFeatures(b.Features.SIMD128);
  if (active) {
    const f = m.getFunction("kernel");
    const block = b.getExpressionInfo(b.getFunctionInfo(f).body);
    const plan = mixedLaneStore(m, f, block.children[0]);
    assert.equal(plan?.period, 1);
    b._BinaryenBlockSetChildAt(b.getFunctionInfo(f).body, 0, plan.body);
    for (const input of [
      m.local.get(2, b.v128),
      m.v128.load(0, 1, m.local.get(1, b.i32)),
    ]) {
      const store = m.v128.store(
        0,
        1,
        m.local.get(0, b.i32),
        m.i64x2.mul(input, kVec(m)),
      );
      assert.equal(mixedLaneStore(m, f, store), undefined);
    }
  }
  assert.ok(m.validate());
  const { instance } = await WebAssembly.instantiate(m.emitBinary());
  m.dispose();
  return instance.exports;
}
function kVec(m) {
  return m.v128.const(Array(16).fill(31));
}
const plain = await build(false),
  mixed = await build(true);
for (let seed = 0; seed < 256; seed++) {
  const snapshots = [plain, mixed].map((api) => {
    const bytes = new Uint8Array(api.memory.buffer, 0, 112);
    for (let i = 0; i < bytes.length; i++) bytes[i] = seed ^ (i * 29);
    api.kernel(4, seed % 37);
    return bytes.slice();
  });
  assert.deepEqual(...snapshots);
}
console.log(
  "GP scheduling preserved live vector locals, signed shifts and distinct lane constants.",
);
