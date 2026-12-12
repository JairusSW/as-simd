import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { lanePopcount, storeLanePopcounts } from "../lib/lane-popcount.js";

for (const [suffix, live, twoInputs, schedule] of [
  ["s", true, false, "all"], ["u", true, false, "all"],
  ["s", false, true, "all"], ["u", false, true, "all"],
  ["s", false, false, "single"], ["u", false, true, "single"],
  ["s", true, false, "swizzle"], ["u", true, true, "shuffle"],
]) {
  const source = !twoInputs ? "(v128.load (local.get $src))" :
    "(v128.xor (v128.load offset=1 (local.get $src)) (v128.load offset=2 (local.get $other)))";
  const wat = `(module (memory (export "memory") 1)
    (func (export "count") (param $dst i32) (param $src i32) (param $other i32) (local $words v128)
      (v128.store (local.tee $src (local.get $dst))
        (v128.and (i64x2.add
          (local.tee $words (i32x4.extadd_pairwise_i16x8_${suffix}
            (i16x8.extadd_pairwise_i8x16_${suffix} (i8x16.popcnt ${source}))))
          (i64x2.shr_u (local.get $words) (i32.const 32)))
          (v128.const i64x2 4294967295 4294967295)))
      ${live ? "(v128.store (i32.const 16) (local.get $words))" : "(nop)"}))`;
  const m = b.parseText(wat);
  m.setFeatures(b.Features.SIMD128);
  const build = async () => (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  const reference = await build();
  const func = m.getFunctionByIndex(0), body = b.getFunctionInfo(func).body;
  const store = b.getExpressionInfo(body).children[0], value = b.getExpressionInfo(store).value;
  const inputs = new Map();
  const horizontal = schedule === "swizzle" || schedule === "shuffle" ? schedule : undefined;
  const rewritten = lanePopcount(m, func, value, inputs, horizontal);
  assert.notEqual(rewritten, value);
  b._BinaryenStoreSetValue(store, rewritten);
  if (horizontal) {
    assert.ok(m.emitText().includes("i8x16." + horizontal));
  } else {
    const split = storeLanePopcounts(m, func, store, inputs, schedule);
    assert.notEqual(split, store);
    b._BinaryenBlockSetChildAt(body, 0, split);
  }
  assert.ok(m.validate());
  assert.equal(m.emitText().includes("v128.load"), live || (twoInputs && schedule === "single"));
  const candidate = await build();
  for (const [dst, other] of [[0, 0], [4, 3], [17, 14], [65519, 65518],
    [65520, 2], [65521, 1], [65528, 0], [-1, 0], [1, 65519], [2, 65518], [3, -1]]) {
    const results = [reference, candidate].map(api => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 64; i++) bytes[i] = bytes[65536-64+i] = (dst + i * 43) & 255;
      let trapped = false;
      try { api.count(dst, 0, other); } catch (e) { assert.ok(e instanceof WebAssembly.RuntimeError); trapped = true; }
      return [trapped, bytes.slice(0, 64), bytes.slice(-64)];
    });
    assert.deepEqual(...results);
  }
  m.dispose();
}
