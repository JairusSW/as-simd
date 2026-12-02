import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseRoundedAverage } from "../lib/rounded-average.js";

const m = new b.Module();
const get = (index) => m.local.get(index, b.v128);
const tee = (index, value) => m.local.tee(index, value, b.v128);
function expression({
  second = get(1),
  x = 1,
  y = 0,
  shift = 1,
  signed = false,
} = {}) {
  const distance = m.v128.xor(get(x), get(y));
  const half = signed ? m.i8x16.shr_s : m.i8x16.shr_u;
  return m.i8x16.sub(
    m.v128.or(get(0), second),
    half(distance, m.i32.const(shift)),
  );
}
const valid = expression();
assert.notEqual(fuseRoundedAverage(m, valid), valid);
for (const invalid of [
  expression({ second: tee(1, tee(0, get(2))) }),
  expression({ second: tee(0, get(2)) }),
  expression({ x: 2 }),
  expression({ shift: 2 }),
  expression({ signed: true }),
])
  assert.equal(fuseRoundedAverage(m, invalid), invalid);
m.dispose();
console.log(
  "Rounded-average fusion preserved local writes, lane widths and shift semantics.",
);
