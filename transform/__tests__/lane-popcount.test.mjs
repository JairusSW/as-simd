import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { lanePopcount, storeLanePopcounts } from "../lib/lane-popcount.js";

for (const suffix of ["s", "u"]) {
  const wat = `(module (memory (export "memory") 1)
    (func (export "count") (param $dst i32) (param $src i32) (local $words v128)
      (v128.store (local.tee $src (local.get $dst))
        (v128.and (i64x2.add
          (local.tee $words (i32x4.extadd_pairwise_i16x8_${suffix}
            (i16x8.extadd_pairwise_i8x16_${suffix} (i8x16.popcnt (v128.load (local.get $src))))))
          (i64x2.shr_u (local.get $words) (i32.const 32)))
          (v128.const i64x2 4294967295 4294967295)))
      (v128.store (i32.const 16) (local.get $words))))`;
  const m = b.parseText(wat);
  m.setFeatures(b.Features.SIMD128);
  const build = async () => (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  const reference = await build();
  const func = m.getFunctionByIndex(0), body = b.getFunctionInfo(func).body;
  const store = b.getExpressionInfo(body).children[0], value = b.getExpressionInfo(store).value;
  const inputs = new Map();
  const rewritten = lanePopcount(m, func, value, inputs);
  assert.notEqual(rewritten, value);
  b._BinaryenStoreSetValue(store, rewritten);
  const split = storeLanePopcounts(m, func, store, inputs);
  assert.notEqual(split, store);
  b._BinaryenBlockSetChildAt(body, 0, split);
  assert.ok(m.validate());
  const candidate = await build();
  for (const dst of [0, 1, 4, 17, 65519, 65520, 65521, 65528, -1]) {
    const results = [reference, candidate].map(api => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 64; i++) bytes[i] = bytes[65536-64+i] = (dst + i * 43) & 255;
      let trapped = false;
      try { api.count(dst, 0); } catch (e) { assert.ok(e instanceof WebAssembly.RuntimeError); trapped = true; }
      return [trapped, bytes.slice(0, 64), bytes.slice(-64)];
    });
    assert.deepEqual(...results);
  }
  m.dispose();
}
