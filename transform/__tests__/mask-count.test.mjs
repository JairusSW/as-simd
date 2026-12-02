import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseMaskCounts } from "../lib/mask-count.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const count = (offset) =>
  m.i32.popcnt(m.i16x8.bitmask(m.v128.load(offset, 1, m.i32.const(0))));
const partial = m.i32.add(m.local.get(0, b.i32), count(0));
const sum = m.i32.add(partial, count(16));
const fused = fuseMaskCounts(m, sum);
assert.notEqual(fused, sum);
m.addFunction("combined", b.i32, b.i32, [], fused);
m.addFunctionExport("combined", "combined");
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(m.emitBinary());
const lanes = new Int16Array(api.memory.buffer, 0, 16);
for (let signs = 0; signs < 65536; signs++) {
  let expected = 0x7ffffffc;
  for (let i = 0; i < 16; i++) {
    const negative = (signs >> i) & 1;
    const magnitude = (signs + i * 2179) & 32767;
    lanes[i] = negative ? ~magnitude : magnitude;
    expected += negative;
  }
  assert.equal(api.combined(0x7ffffffc), expected | 0);
}
m.dispose();
console.log(
  "Packed sign counts matched all 65,536 sign patterns and wrapping i32 accumulation.",
);
