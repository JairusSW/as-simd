import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseMaskCounts, fuseWideSignCounts } from "../lib/mask-count.js";

import { packedPredicate } from "../lib/packed-predicate.js";
import { fuseSelectedMasks } from "../lib/simd.js";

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

const predicates = new b.Module();
predicates.setFeatures(b.Features.SIMD128);
predicates.setMemory(1, 1, "memory");
const input = (offset) =>
  predicates.v128.load(offset, 1, predicates.i32.const(0));
const compare = (op, offset, k) =>
  predicates.i16x8[op](
    input(offset),
    predicates.i16x8.splat(predicates.i32.const(k)),
  );
const names = [];
for (const op of [
  "eq",
  "ne",
  "lt_s",
  "lt_u",
  "le_s",
  "le_u",
  "gt_s",
  "gt_u",
  "ge_s",
  "ge_u",
]) {
  for (const k of [-127, -1, 0, 1, 126]) {
    const name = op + k;
    const func = predicates.addFunction(
      name,
      b.none,
      b.i32,
      [],
      predicates.i32.const(0),
    );
    const left = compare(op, 0, k),
      right = compare(op, 16, k);
    const packed = packedPredicate(predicates, func, left, right);
    assert.ok(packed, name);
    const scalar = predicates.i8x16.bitmask(packed);
    b._BinaryenFunctionSetBody(func, scalar);
    predicates.addFunctionExport(name, name);
    const plain = predicates.i32.or(
      predicates.i16x8.bitmask(left),
      predicates.i32.shl(
        predicates.i16x8.bitmask(right),
        predicates.i32.const(8),
      ),
    );
    predicates.addFunction(name + "Plain", b.none, b.i32, [], plain);
    predicates.addFunctionExport(name + "Plain", name + "Plain");
    names.push(name);
    for (const endpoint of [-129, -128, 127, 128, 32767, 32768]) {
      assert.equal(
        packedPredicate(
          predicates,
          func,
          compare(op, 0, endpoint),
          compare(op, 16, endpoint),
        ),
        0,
      );
    }
    assert.equal(
      packedPredicate(predicates, func, left, compare(op, 16, k + 1)),
      0,
    );
  }
}
assert.ok(predicates.validate());
const {
  instance: { exports: masks },
} = await WebAssembly.instantiate(predicates.emitBinary());
const words = new Uint16Array(masks.memory.buffer, 0, 16);
for (let base = 0; base < 65536; base += 16) {
  for (let i = 0; i < 16; i++) words[i] = (base + i) * 40503;
  for (const name of names)
    assert.equal(masks[name](), masks[name + "Plain"](), name);
}
predicates.dispose();
console.log(
  "Packed signed and unsigned comparisons preserved every lane bit for all UTF-16 values.",
);

const selected = new b.Module();
selected.setFeatures(b.Features.SIMD128);
selected.setMemory(1, 1, "memory");
for (const [shape, width] of [["i8x16", 16], ["i16x8", 8], ["i32x4", 4], ["i64x2", 2]]) {
  const [left, right] = [0, 1].map(index => selected[shape].bitmask(
    selected.v128.load(0, 1, selected.local.get(index, b.i32)),
  ));
  for (const [name, a, c] of [
    ["full", 0x5555, 0xaaaa], ["sparse", 1, 2], ["overlap", 3, 2],
  ]) {
    const lo = selected.i32.and(selected.i32.const(a), left);
    const hi = selected.i32.and(right, selected.i32.const(c));
    const original = selected.i32.or(lo, hi);
    const fused = fuseSelectedMasks(selected, original);
    assert.equal(fused === original, name === "overlap");
    const signature = b.createType([b.i32, b.i32]);
    for (const [profile, code] of [["plain", original], ["auto", fused]]) {
      const exportName = `${shape}-${name}-${profile}`;
      selected.addFunction(exportName, signature, b.i32, [], code);
      selected.addFunctionExport(exportName, exportName);
    }
  }
}
const observed = selected.block(null, [
  selected.i32.store8(0, 1, selected.i32.const(0), selected.i32.const(42)),
  selected.v128.load(0, 1, selected.local.get(0, b.i32)),
], b.v128);
const ordered = fuseSelectedMasks(selected, selected.i32.or(
  selected.i32.and(selected.i8x16.bitmask(observed), selected.i32.const(0x5555)),
  selected.i32.and(selected.i8x16.bitmask(selected.v128.load(0, 1, selected.local.get(1, b.i32))), selected.i32.const(0xaaaa)),
));
selected.addFunction("ordered", b.createType([b.i32, b.i32]), b.i32, [], ordered);
selected.addFunctionExport("ordered", "ordered");
assert.ok(selected.validate());
const {
  instance: { exports: gates },
} = await WebAssembly.instantiate(selected.emitBinary());
const buffer = new Uint8Array(gates.memory.buffer);
for (const shape of ["i8x16", "i16x8", "i32x4", "i64x2"]) {
  for (const name of ["full", "sparse"]) {
    const plain = gates[`${shape}-${name}-plain`], auto = gates[`${shape}-${name}-auto`];
    for (let state = 0; state < 65536; ++state) {
      for (let i = 0; i < 16; ++i) {
        buffer[i] = (state >> i & 1) * 128 + i;
        buffer[16 + i] = (state * 40503 >> i & 1) * 128 + i;
      }
      assert.equal(auto(0, 16), plain(0, 16));
    }
    assert.throws(() => auto(65522, 16), WebAssembly.RuntimeError);
    assert.throws(() => auto(0, 65522), WebAssembly.RuntimeError);
  }
}
buffer[0] = 0;
assert.throws(() => gates.ordered(16, 65522), WebAssembly.RuntimeError);
assert.equal(buffer[0], 42);
selected.dispose();
console.log("Merged sign selections matched disjoint full and sparse masks at every lane width.");

const wide = new b.Module();
wide.setFeatures(b.Features.SIMD128);
wide.setMemory(1, 1, "memory");
for (const schedule of ["shuffle", "narrow", "swar"]) {
  const wordCount = index => {
    const ptr = wide.local.get(1, b.i32);
    const load = wide.v128.load(index * 16, 1, ptr);
    const observed = wide.block(null, [
      wide.i32.store8(index, 1, wide.i32.const(0), wide.i32.const(index + 1)),
      load,
    ], b.v128);
    return wide.i32.popcnt(wide.i32x4.bitmask(observed));
  };
  const [a, c, d, e] = [0, 1, 2, 3].map(wordCount);
  const acc = wide.local.get(0, b.i32);
  const left = wide.i32.add(a, c), right = wide.i32.add(d, e);
  const original = wide.i32.add(acc, wide.i32.add(left, right));
  const fused = fuseWideSignCounts(wide, original, schedule);
  assert.notEqual(fused, original);
  assert.equal(fuseWideSignCounts(wide, left, schedule), left);
  const lateAccumulator = wide.i32.add(wide.i32.add(left, right), acc);
  assert.equal(fuseWideSignCounts(wide, lateAccumulator, schedule), lateAccumulator);
  wide.addFunction(schedule, b.createType([b.i32, b.i32]), b.i32, [], fused);
  wide.addFunctionExport(schedule, schedule);
}
assert.ok(wide.validate());
const { instance: { exports: packed } } = await WebAssembly.instantiate(wide.emitBinary());
const samples = new DataView(packed.memory.buffer);
for (const schedule of ["shuffle", "narrow", "swar"]) {
  const count = packed[schedule];
  for (let pattern = 0; pattern < 65536; ++pattern) {
    let total = 0x7ffffff8;
    for (let i = 0; i < 16; ++i) {
      const negative = pattern >> i & 1;
      const magnitude = Math.imul(pattern + i, 178183) & 0x7fffffff;
      samples.setInt32(65 + 4 * i, negative ? ~magnitude : magnitude, true);
      total += negative;
    }
    assert.equal(count(0x7ffffff8, 65), total | 0);
  }
  const progress = new Uint8Array(packed.memory.buffer, 0, 4);
  progress.fill(0);
  assert.throws(() => count(0, 65536 - 47), WebAssembly.RuntimeError);
  assert.deepEqual([...progress], [1, 2, 3, 0]);
}
wide.dispose();
console.log("Wide sign counts matched all sign patterns and preserved effects before a trapping load.");
