import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { hoistLoopConstants } from "../lib/loop-constants.js";

const k = "(v128.const i32x4 0x7f800001 0xffc01234 0x80000000 0x01234567)";
const stores = [0, 16, 32, 48]
  .map(
    (offset) =>
      `(v128.store offset=${offset} (local.get $dst) (v128.xor (v128.load offset=${offset} (local.get $dst)) ${k}))`,
  )
  .join(" ");
const wat = `(module (memory (export "memory") 1 65536)
  (func (export "run") (param $dst i32) (param $n i32)
    (loop $again ${stores} (br_if $again (local.tee $n (i32.sub (local.get $n) (i32.const 1)))))))`;
for (const feature of [
  b.Features.Memory64,
  b.Features.MultiMemory,
  b.Features.CustomPageSizes,
]) {
  const m = b.parseText(wat);
  m.setFeatures(b.Features.SIMD128 | feature);
  assert.equal(hoistLoopConstants(m), 0);
  m.dispose();
}
const m = b.parseText(wat);
m.setFeatures(b.Features.SIMD128);
const withVectorLocal = b.parseText(wat.replace("(loop $again", "(local v128) (loop $again"));
withVectorLocal.setFeatures(b.Features.SIMD128);
assert.equal(hoistLoopConstants(withVectorLocal, 1), 0);
assert.equal(hoistLoopConstants(withVectorLocal, 2), 1);
assert.ok(withVectorLocal.validate());
withVectorLocal.dispose();
const instantiate = async () =>
  (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
const reference = await instantiate();
assert.equal(hoistLoopConstants(m, 1), 1);
assert.ok(m.validate());
const optimized = await instantiate();
m.dispose();
for (let i = 0; i <= 65536; i++) assert.equal(i & 0xfffe0000, 0);
for (const pages of [0, 1, 7]) {
  for (const api of [reference, optimized]) api.memory.grow(pages);
  for (const dst of [3, reference.memory.buffer.byteLength - 31]) {
    const results = [reference, optimized].map((api) => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 64 && dst + i < bytes.length; i++)
        bytes[dst + i] = i * 11 + pages;
      let trapped = false;
      try {
        api.run(dst, 3);
      } catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        trapped = true;
      }
      return [trapped, bytes.slice(dst, dst + 64)];
    });
    assert.deepEqual(...results);
  }
}
console.log(
  "Loop-invariant literals preserved lane bits, memory growth, partial writes and traps.",
);
