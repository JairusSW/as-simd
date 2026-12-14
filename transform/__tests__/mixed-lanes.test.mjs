import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { mixedLaneStore } from "../lib/mixed-lanes.js";
import { VectorLoopUnroller } from "../lib/unroll.js";
import "./map-lane-shifts.test.mjs";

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

process.env.AS_SIMD_MIXED_ROTATES = "gp";
const first = `(v128.or
  (i64x2.shl (local.tee $x (v128.load (local.get $src))) (local.tee $distance (i32.const 71)))
  (i64x2.shr_u (local.get $x) (i32.sub (i32.const 64) (local.get $distance))))`;
const shifted = `(v128.xor
  (i64x2.shr_u (local.tee $x ${first}) (i32.const 13))
  (i64x2.shl (local.get $x) (i32.const 51)))`;
async function rotateModule(active, liveDistance = false, memorySchedule = "") {
  const m = b.parseText(`(module (memory (export "memory") 1)
    (func $rotates (export "rotates") (param $dst i32) (param $src i32)
      (local $x v128) (local $distance i32)
      (v128.store (local.get $dst) ${shifted})
      ${liveDistance ? '(i32.store offset=16 (local.get $dst) (local.get $distance))' : '(nop)'}))`);
  m.setFeatures(b.Features.SIMD128);
  if (active) {
    const func = m.getFunction("rotates");
    const { body } = b.getFunctionInfo(func);
    const store = b.getExpressionInfo(body).children[0];
    const original = process.env.AS_SIMD_MIXED_WORD_MEMORY;
    process.env.AS_SIMD_MIXED_WORD_MEMORY = memorySchedule;
    const plan = mixedLaneStore(m, func, store);
    if (original === undefined) delete process.env.AS_SIMD_MIXED_WORD_MEMORY;
    else process.env.AS_SIMD_MIXED_WORD_MEMORY = original;
    if (liveDistance) assert.equal(plan, undefined);
    else {
      assert.equal(plan?.period, 1);
      b._BinaryenBlockSetChildAt(body, 0, plan.body);
      const wat = m.emitText();
      assert.equal((wat.match(/\(i64\.rotl/g) ?? []).length, 4);
      assert.equal((wat.match(/\(v128\.load/g) ?? []).length, ["load", "both"].includes(memorySchedule) ? 1 : 0);
      assert.equal((wat.match(/\(v128\.store/g) ?? []).length, ["store", "both"].includes(memorySchedule) ? 1 : 0);
    }
  }
  assert.ok(m.validate());
  const { instance } = await WebAssembly.instantiate(m.emitBinary());
  m.dispose();
  return instance.exports;
}
await rotateModule(true, true);
const rotatePair = await Promise.all([rotateModule(false),
  ...["", "load", "store", "both"].map(mode => rotateModule(true, false, mode))]);
for (const [dst, src] of [[1, 8], [7, 2], [11, 11], [65529, 0], [4, 65527]]) {
  const results = rotatePair.map(api => {
    const memory = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < 64; i++) memory[i] = memory[65535 - i] = (17 * i + 99) & 255;
    let trapped = false;
    try {
      api.rotates(dst, src);
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      trapped = true;
    }
    return [trapped, memory.slice(0, 64), memory.slice(-64)];
  });
  for (const result of results.slice(1)) assert.deepEqual(result, results[0]);
}
console.log("Packed rotates preserve writes before traps and leave live shift counts in place.");

process.env.AS_SIMD_MIXED_VARIABLE_ROTATES = "1";
async function variableRotates(active) {
  const source = (combine, other) => `(v128.store (local.get $dst)
    (v128.or
      (i64x2.shr_u (local.tee $x
        (v128.${combine}
          (i64x2.shl (local.tee $x (v128.load (local.get $src))) (local.get $first))
          (i64x2.shr_u (local.get $x) (i32.sub (i32.const 64) (local.get $${other})))))
        (local.get $second))
      (i64x2.shl (local.get $x) (i32.sub (i32.const 0) (local.get $second)))))`;
  const kernels = [["valid", "or", "first"], ["xor", "xor", "first"], ["mismatch", "or", "second"]];
  const m = b.parseText(`(module (memory (export "memory") 1)
    ${kernels.map(([name, kind, other]) => `(func $${name} (export "${name}")
      (param $dst i32) (param $src i32) (param $first i32) (param $second i32)
      (local $x v128) ${source(kind, other)} (nop))`).join("\n")})`);
  m.setFeatures(b.Features.SIMD128);
  if (active) {
    for (const [name] of kernels) {
      const func = m.getFunction(name);
      const body = b.getFunctionInfo(func).body;
      const plan = mixedLaneStore(m, func, b.getExpressionInfo(body).children[0]);
      assert.equal(plan !== undefined, name === "valid", name);
      if (plan) b._BinaryenBlockSetChildAt(body, 0, plan.body);
    }
    assert.match(m.emitText(), /\(i64\.rotl/);
    assert.match(m.emitText(), /\(i64\.rotr/);
  }
  assert.ok(m.validate());
  const { instance } = await WebAssembly.instantiate(m.emitBinary());
  m.dispose();
  return instance.exports;
}
const variable = await Promise.all([variableRotates(false), variableRotates(true)]);
for (const first of [-2147483648, -129, -65, -64, -1, ...Array.from({ length: 65 }, (_, i) => i), 2147483647]) {
  for (const [dst, src] of [[1, 8], [7, 2], [11, 11], [65529, 0], [4, 65527]]) {
    const snapshots = variable.map(api => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 64; i++) bytes[i] = bytes[65535 - i] = (17 * i + 99) & 255;
      let trapped = false;
      try {
        api.valid(dst, src, first, first + 17);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, bytes.slice(0, 64), bytes.slice(-64)];
    });
    assert.deepEqual(...snapshots);
  }
}
console.log("Variable rotates preserved wrapped distances, overlap and memory traps.");

process.env.AS_SIMD_MIXED_TWO_LOADS = "1";
async function rotateWithCountWrite(active, memorySchedule = "") {
  const m = b.parseText(`(module (memory (export "memory") 1)
    (func $kernel (export "kernel") (param $dst i32) (param $count i32) (param $scratch i32)
      (result i32) (local $word v128)
      (v128.store (i32.add (local.get $dst) (local.get $scratch))
        (i64x2.add
          (v128.or
            (i64x2.shr_u
              (local.tee $word
                (v128.or
                  (i64x2.shl (local.tee $word (v128.load (local.get $scratch)))
                    (local.tee $scratch (local.get $count)))
                  (i64x2.shr_u (local.get $word) (i32.sub (i32.const 64) (local.get $count)))))
              (local.get $scratch))
            (i64x2.shl (local.get $word) (i32.sub (i32.const 64) (local.get $scratch))))
          (v128.load (local.get $scratch))))
      (local.get $scratch)))`);
  m.setFeatures(b.Features.SIMD128);
  if (active) {
    const func = m.getFunction("kernel");
    const { body } = b.getFunctionInfo(func);
    process.env.AS_SIMD_MIXED_WORD_MEMORY = memorySchedule;
    const plan = mixedLaneStore(m, func, b.getExpressionInfo(body).children[0]);
    delete process.env.AS_SIMD_MIXED_WORD_MEMORY;
    assert.equal(plan?.period, 1);
    b._BinaryenBlockSetChildAt(body, 0, plan.body);
    const wat = m.emitText();
    assert.equal((wat.match(/\(v128\.load/g) ?? []).length, memorySchedule === "both" ? 2 : 0);
  }
  assert.ok(m.validate());
  const { instance } = await WebAssembly.instantiate(m.emitBinary());
  m.dispose();
  return instance.exports;
}
const countWrites = await Promise.all([rotateWithCountWrite(false), rotateWithCountWrite(true), rotateWithCountWrite(true, "both")]);
for (const [dst, count, scratch] of [[33, 1, 7], [2, 7, 1], [15, 0, 0], [4, 64, 7],
  [3, 65526, 3], [65511, 7, 12], [33, -1, 15]]) {
  const snapshots = countWrites.map(api => {
    const bytes = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < 128; i++) bytes[i] = bytes[65535 - i] = (71 * i + 9) & 255;
    let result;
    try {
      result = api.kernel(dst, count, scratch);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
    }
    return [result, bytes.slice(0, 128), bytes.slice(-128)];
  });
  for (const snapshot of snapshots.slice(1)) assert.deepEqual(snapshot, snapshots[0]);
}
console.log("Scalar count assignments preserve the old destination, source loads and live-out locals.");

process.env.AS_SIMD_MIXED_BYTE_ROTATES = "1";
async function byteRotates(active) {
  const mask = [5, 6, 7, 0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 15, 8, 9];
  const both = mask.map((byte, output) => byte + 16 * (output & 1)).join(" ");
  const bytes = mask.join(" ");
  const first = `(i8x16.shuffle ${both}
    (local.tee $word (v128.load (local.get $src))) (local.get $word))`;
  const swizzle = `(i8x16.swizzle ${first} (v128.const i8x16 ${bytes}))`;
  const trapping = `(i8x16.shuffle ${bytes} ${swizzle} (v128.load (local.get $dst)))`;
  const crossLane = `(i8x16.shuffle 8 ${mask.slice(1).join(" ")} ${swizzle} (local.get $word))`;
  const wrapping = `(i8x16.swizzle ${first} (v128.const i8x16 21 ${mask.slice(1).join(" ")}))`;
  const m = b.parseText(`(module (memory (export "memory") 1)
    ${Object.entries({ valid: swizzle, trapping, crossLane, wrapping }).map(([name, value]) => `
      (func $${name} (export "${name}") (param $dst i32) (param $src i32) (local $word v128)
        (v128.store (local.get $dst) ${value})
        (v128.store offset=24 (local.get $dst) (local.get $word)))`).join("")})`);
  m.setFeatures(b.Features.SIMD128);
  if (active) {
    for (const name of ["valid", "trapping", "crossLane", "wrapping"]) {
      const func = m.getFunction(name);
      const { body } = b.getFunctionInfo(func);
      const plan = mixedLaneStore(m, func, b.getExpressionInfo(body).children[0]);
      assert.equal(plan?.period, name === "valid" ? 1 : undefined, name);
      if (plan) b._BinaryenBlockSetChildAt(body, 0, plan.body);
    }
    const printed = m.emitText();
    assert.match(printed, /\(i64\.rotr[^]*?\(i64\.const 40\)/);
    assert.match(printed, /\(i64\.rotr[^]*?\(i64\.const 16\)/);
  }
  assert.ok(m.validate());
  const { instance } = await WebAssembly.instantiate(m.emitBinary());
  m.dispose();
  return instance.exports;
}
const byteVariants = await Promise.all([byteRotates(false), byteRotates(true)]);
delete process.env.AS_SIMD_MIXED_ROTATES;
delete process.env.AS_SIMD_MIXED_BYTE_ROTATES;
process.env.AS_SIMD_TARGET = "arm64";
process.env.AS_SIMD_ENGINE = "v8";
byteVariants.push(await byteRotates(true));
for (const name of ["valid", "trapping", "crossLane", "wrapping"]) {
  for (const [dst, src] of [[1, 9], [17, 1], [7, 7], [65506, 1], [1, 65525], [65525, 1]]) {
    const snapshots = byteVariants.map(api => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < 64; i++) bytes[i] = bytes[65535 - i] = (71 * i + 9) & 255;
      let trapped = false;
      try {
        api[name](dst, src);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, bytes.slice(0, 64), bytes.slice(-64)];
    });
    for (const snapshot of snapshots.slice(1)) assert.deepEqual(snapshot, snapshots[0]);
  }
}
console.log("Byte rotates preserve independent lane distances, live locals, overlap and traps.");

const pipelineWat = `(module (memory (export "memory") 1)
  (func $kernel (export "kernel") (param $dst i32) (param $src i32) (param $count i32) (result i64)
    (local $old i32) (local $word v128)
    (loop $blocks
      (local.set $count (i32.sub (local.tee $old (local.get $count)) (i32.const 1)))
      (if (local.get $old) (then
        (v128.store (local.get $dst) ${expression})
        (local.set $dst (i32.add (local.get $dst) (i32.const 16)))
        (local.set $src (i32.add (local.get $src) (i32.const 16)))
        (br $blocks))))
    (i64x2.extract_lane 1 (local.get $word))))`;

async function pipelineModule(width, order = "") {
  const m = b.parseText(pipelineWat);
  m.setFeatures(b.Features.SIMD128);
  if (width) {
    process.env.AS_SIMD_MIXED_PIPELINE = String(width);
    process.env.AS_SIMD_MIXED_PIPELINE_ORDER = order;
    const func = m.getFunction("kernel");
    const { body: outer } = b.getFunctionInfo(func);
    const loop = b.getExpressionInfo(outer).children[0];
    b._BinaryenBlockSetChildAt(outer, 0, new VectorLoopUnroller(m, true).rewrite(loop, func));
    assert.match(m.emitText(), /loop \$blocks-as-simd-mixed-pipeline/);
  }
  assert.ok(m.validate());
  const { instance } = await WebAssembly.instantiate(m.emitBinary());
  m.dispose();
  return instance.exports;
}

process.env.AS_SIMD_MIXED_ROTATES = "mixed";
const pipelineVariants = [await pipelineModule(0), await pipelineModule(4),
  await pipelineModule(8), await pipelineModule(4, "serial")];
for (const count of [0, 255, 256, 257, 264, 265]) {
  const almostFits = 65536 - 16 * count + 1;
  for (const [dst, src] of [[1, 10001], [10001, 1], [1, 9], [9, 1], [9, 9],
    [almostFits, 1], [1, almostFits]]) {
    const results = pipelineVariants.map(api => {
      const memory = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < memory.length; ++i) memory[i] = (i ^ (i >> 7)) * 29;
      let liveWord;
      try {
        liveWord = api.kernel(dst, src, count);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
      }
      return [liveWord, memory.slice()];
    });
    for (const result of results.slice(1)) assert.deepEqual(result, results[0], `${dst}, ${src}, ${count}`);
  }
}
console.log("Guarded GP and SIMD pipelines preserve live-out lanes, overlap and trap prefixes.");
