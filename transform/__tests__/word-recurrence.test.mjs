import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { lowerWordRecurrences } from "../lib/word-recurrence.js";

function kernel({ shift = 41, scratch = 5, after = "", shared = false, byteCount = false, stride = 32 } = {}) {
  const step = (state, sum, offset) => `(local.set ${state}
    (i64x2.mul (v128.const i64x2 19 23) (v128.or
      (i64x2.shr_u (local.tee ${sum} (i64x2.add
        (i64x2.mul (i64x2.splat (local.get 2)) (v128.load offset=${offset} (local.get 0)))
        (local.get ${state}))) (i32.const ${shift}))
      (i64x2.shl (local.get ${sum}) (i32.const 23)))))`;
  return b.parseText(`(module (memory $mem ${shared ? "1 1 shared" : "1"})
    (export "memory" (memory $mem))
    (func $process (param i32 i32 i64) (local v128 v128 v128 v128)
      (local.set 3 (v128.const i64x2 1 2)) (local.set 4 (v128.const i64x2 3 4))
      (loop $again
        ${step(3, scratch, 0)} ${step(4, 6, 16)} ${after}
        (local.set 0 (i32.add (local.get 0) (i32.const ${stride})))
        (br_if $again ${byteCount
          ? "(i32.ge_u (local.tee 1 (i32.sub (local.get 1) (i32.const 32))) (i32.const 32))"
          : "(local.tee 1 (i32.sub (local.get 1) (i32.const 1)))"}))
      ${[3, 4, 5, 6].map((s, i) => `(v128.store (i32.const ${i * 16}) (local.get ${s}))`).join(" ")})
    (export "process" (func $process)))`);
}

function apply(m) {
  const fn = m.getFunction("process");
  const body = b.getFunctionInfo(fn).body;
  const { children } = b.getExpressionInfo(body);
  const index = children.findIndex((e) => b.getExpressionId(e) === b.LoopId);
  const result = lowerWordRecurrences(m, fn, children[index]);
  b._BinaryenBlockSetChildAt(body, index, result);
  return result !== children[index];
}

const original = kernel(),
  optimized = kernel();
assert.ok(apply(optimized));
optimized.setFeatures(b.Features.All);
assert.ok(optimized.validate());
const [plain, auto] = await Promise.all(
  [original, optimized].map(async (m) => {
    const { instance } = await WebAssembly.instantiate(m.emitBinary());
    m.dispose();
    return instance.exports;
  }),
);
for (const [start, rounds] of [
  [127, 1],
  [128, 3],
  [17, 31],
  [65505, 1],
  [65504, 2],
]) {
  const outputs = [plain, auto].map((api) => {
    const bytes = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 79) ^ (i >>> 3);
    if (start + rounds * 32 > bytes.length)
      assert.throws(
        () => api.process(start, rounds, -37n),
        WebAssembly.RuntimeError,
      );
    else api.process(start, rounds, -37n);
    return bytes.slice();
  });
  assert.deepEqual(...outputs);
}
for (const options of [
  { shift: 42 },
  { scratch: 4 },
  { after: "(drop (local.get 6))" },
  { shared: true },
]) {
  const m = kernel(options);
  assert.equal(apply(m), false);
  m.dispose();
}
console.log(
  "Word recurrence lowering preserved four live vector locals, traps and lane order.",
);

const reference = kernel({byteCount: true});
for (const schedule of ["2", "4", "early2", "early4", "mixed2", "mixed4"]) {
  process.env.AS_SIMD_WORD_RECURRENCE_STRIPES = schedule;
  const striped = kernel({byteCount: true});
  assert.ok(apply(striped));
  const text = striped.emitText();
  assert.match(text, /as-simd-stripes/);
  if (schedule.startsWith("mixed")) assert.match(text, /i64x2\.mul/);
  const changed = kernel({byteCount: true, stride: 31});
  assert.ok(apply(changed));
  assert.doesNotMatch(changed.emitText(), /as-simd-stripes/);
  changed.dispose();
  const pair = await Promise.all([reference, striped].map(async m => {
    m.setFeatures(b.Features.SIMD128);
    assert.ok(m.validate());
    return (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  }));
  for (const [address, length] of [
    [99, 32], [101, 63], [7, 64], [16, 95], [11, 96], [5, 128], [127, 159], [7, 160],
    [65536 - 160, 160], [65536 - 159, 160], [65536 - 32, 192], [0xfffffff8, 192],
  ]) {
    const snapshots = pair.map(api => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < bytes.length; i++) bytes[i] = 7 + i * 21;
      let trapped = false;
      try {
        api.process(address, length, -37n);
      } catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        trapped = true;
      }
      return [trapped, bytes.slice(0, 64)];
    });
    assert.deepEqual(...snapshots);
  }
  striped.dispose();
}
reference.dispose();
console.log("Grouped word recurrences preserved tails, cursor wrap and memory-boundary traps.");
