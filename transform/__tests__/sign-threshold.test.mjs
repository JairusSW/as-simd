import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { signThreshold } from "../lib/sign-threshold.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
const cases = [];
for (const width of [8, 16]) {
  const lane = width === 8 ? m.i8x16 : m.i16x8;
  const all = width === 8 ? 65535 : 255;
  const thresholds =
    width === 8
      ? Array.from({ length: 256 }, (_, i) => i)
      : [
          0, 1, 7, 127, 128, 255, 256, 2048, 32766, 32767, 32768, 32769, 65534,
          65535,
        ];
  for (const k of thresholds) {
    for (const [op, expected] of [
      ["ge_u", (x) => x >= k],
      ["gt_u", (x) => x > k],
      ["le_u", (x) => x <= k],
      ["lt_u", (x) => x < k],
    ]) {
      const n = lane.bitmask(
        lane[op](lane.splat(m.local.get(0, b.i32)), lane.splat(m.i32.const(k))),
      );
      const name = "c" + cases.length;
      m.addFunction(name, b.i32, b.i32, [], signThreshold(m, n));
      m.addFunctionExport(name, name);
      cases.push({ name, width, all, expected });
    }
  }
}
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(m.emitBinary());
for (const { name, width, all, expected } of cases) {
  const f = api[name];
  for (let x = 0; x < 2 ** width; x++)
    assert.equal(f(x), expected(x) ? all : 0);
}
m.dispose();
console.log(
  "Saturating threshold masks matched every byte threshold and all halfword inputs at boundary thresholds.",
);
