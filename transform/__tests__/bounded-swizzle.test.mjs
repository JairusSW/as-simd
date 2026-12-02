import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { boundedSwizzle } from "../lib/bounded-swizzle.js";

const m = new b.Module();
const x = m.local.get(0, b.v128);
const verify = (index, safe) => {
  const strict = m.i8x16.swizzle(x, index);
  const result = boundedSwizzle(m, strict);
  assert.equal(
    b.getExpressionInfo(result).op,
    safe ? b.RelaxedSwizzleVecI8x16 : b.SwizzleVecI8x16,
  );
};
for (let k = 0; k < 256; k++) {
  verify(m.v128.and(x, m.v128.const(Array(16).fill(k))), k < 16);
  verify(m.i8x16.shr_u(x, m.i32.const(k)), (k & 7) >= 4);
}
verify(m.i8x16.shr_s(x, m.i32.const(4)), false);
verify(m.i16x8.shr_u(x, m.i32.const(4)), false);
verify(m.i8x16.shr_u(x, m.local.get(1, b.i32)), false);
verify(x, false);
m.dispose();
console.log("Only proven four-bit indices qualify for relaxed byte lookup.");
