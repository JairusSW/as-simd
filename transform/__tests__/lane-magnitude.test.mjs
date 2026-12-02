import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseLaneMagnitude } from "../lib/lane-magnitude.js";
const x = "(local.get 0)",
  s = "(local.get 1)";
const sub = `(i16x8.sub (v128.xor ${x} ${s}) ${s})`;
const add = `(v128.xor ${s} (i16x8.add ${s} ${x}))`;
function check(result, sign, expected) {
  const m = b.parseText(`(module (memory 1) (func $f (param v128) (local v128)
    (local.set 1 ${sign}) ${result}))`);
  const body = b.getFunctionInfo(m.getFunction("f")).body;
  assert.equal(fuseLaneMagnitude(m, body), expected);
  assert.equal(m.emitText().includes("i16x8.abs"), expected);
  m.dispose();
}
const sign = `(i16x8.shr_s ${x} (i32.const 31))`;
for (const expr of [sub, add]) check(`(local.set 0 ${expr})`, sign, true);
for (const bad of [
  sign.replace("31", "14"),
  sign.replace("shr_s", "shr_u"),
  sign.replace("i16x8", "i8x16"),
])
  check(`(local.set 0 ${sub})`, bad, false);
check(
  `(v128.store (block (result i32) (local.set 0 ${s}) (i32.const 0)) ${sub})`,
  sign,
  false,
);
