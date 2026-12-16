import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseMaskCounts, fuseNarrowThresholdCounts, fuseWideSignCounts, packSignMasks } from "../lib/mask-count.js";
import { foldWordSignLoop } from "../lib/word-sign-loop.js";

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

{
  const wasm = new b.Module();
  wasm.setFeatures(b.Features.SIMD128);
  wasm.setMemory(1, 1, "memory");
  const load = offset => wasm.v128.load(offset, 1, wasm.i32.const(0));
  for (const [width, lanes] of [[16, wasm.i16x8], [32, wasm.i32x4]]) {
    const shift = 128 / width;
    for (const schedule of ["narrow", "shuffle", "mixed"]) {
      const name = schedule + width;
      const func = wasm.addFunction(name, b.none, b.i32, [], wasm.i32.const(0));
      const low = lanes.bitmask(lanes.lt_s(load(0), lanes.splat(wasm.i32.const(0))));
      const high = wasm.i32.shl(lanes.bitmask(lanes.le_s(load(16), lanes.splat(wasm.i32.const(-1)))), wasm.i32.const(shift));
      const original = wasm.i32.or(low, high);
      const folded = packSignMasks(wasm, func, original, schedule);
      assert.notEqual(folded, original);
      assert.doesNotMatch(wasm.emitText(folded), /\b(?:i16x8|i32x4)\.(?:lt_s|le_s)\b/);
      b._BinaryenFunctionSetBody(func, folded);
      wasm.addFunctionExport(name, name);
      const reversed = wasm.i32.or(high, low);
      assert.equal(packSignMasks(wasm, func, reversed, schedule), reversed);
      const wrongShift = wasm.i32.or(low, wasm.i32.shl(lanes.bitmask(load(16)), wasm.i32.const(shift - 1)));
      assert.equal(packSignMasks(wasm, func, wrongShift, schedule), wrongShift);
    }
  }
  const { instance: { exports } } = await WebAssembly.instantiate(wasm.emitBinary());
  for (const [width, values] of [[16, new Int16Array(exports.memory.buffer, 0, 16)],
    [32, new Int32Array(exports.memory.buffer, 0, 8)]]) {
    for (let mask = 0; mask < 2 ** values.length; ++mask) {
      for (let i = 0; i < values.length; ++i) {
        const magnitude = (Math.imul(mask + 23, i * 397 + 31) >>> 0) % 2 ** (width - 1);
        values[i] = mask & (1 << i) ? ~magnitude : magnitude;
      }
      for (const schedule of ["narrow", "shuffle", "mixed"]) assert.equal(exports[schedule + width](), mask);
    }
  }
  wasm.dispose();
}

{
  const wasm = new b.Module();
  wasm.setFeatures(b.Features.SIMD128);
  const lane = wasm.i16x8;
  const count = (relation, value, bound) => wasm.i32.popcnt(lane.bitmask(
    lane[relation](lane.splat(wasm.local.get(value, b.i32)), lane.splat(wasm.i32.const(bound)))));
  for (const mixed of [false, true]) for (const inverse of [false, true]) {
    const name = `thresholds${Number(mixed)}${Number(inverse)}`;
    const func = wasm.addFunction(name, b.createType([b.i32, b.i32]), b.i32, [], wasm.i32.const(0));
    const expr = wasm.i32.add(wasm.i32.add(wasm.i32.const(17), count("ge_u", 0, 128)),
      count(inverse ? "lt_u" : "gt_u", 1, inverse ? 32768 : 2047));
    const folded = fuseNarrowThresholdCounts(wasm, func, expr, mixed);
    assert.notEqual(folded, expr, name);
    b._BinaryenFunctionSetBody(func, folded);
    wasm.addFunctionExport(name, name);
    const irregular = wasm.i32.add(count("ge_u", 0, 129), count("ge_u", 1, 2048));
    assert.equal(fuseNarrowThresholdCounts(wasm, func, irregular, mixed), irregular);
  }
  const { instance: { exports } } = await WebAssembly.instantiate(wasm.emitBinary());
  for (let a = 0; a < 65536; ++a) {
    const b = a * 40503 & 65535;
    for (const mixed of [0, 1]) {
      assert.equal(exports[`thresholds${mixed}0`](a, b), 17 + 8 * (Number(a >= 128) + Number(b >= 2048)));
      assert.equal(exports[`thresholds${mixed}1`](a, b), 17 + 8 * (Number(a >= 128) + Number(b < 32768)));
    }
  }
  wasm.dispose();
}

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
  for (const [name, op, a, c, shouldFold] of [
    ["full", "or", 0x5555, 0xaaaa, true], ["sparse", "or", 1, 2, true], ["overlap", "or", 3, 2, false],
    ["xor-disjoint", "xor", 1, 2, true], ["xor-same", "xor", 0xa7, 0xa7, true],
    ["or-same", "or", 0xa7, 0xa7, true], ["and-overlap", "and", 0xa7, 0xf5, true],
    ["and-one", "and", null, 0xf5, true], ["and-disjoint", "and", 1, 2, false],
  ]) {
    const lo = a === null ? left : selected.i32.and(selected.i32.const(a), left);
    const hi = selected.i32.and(right, selected.i32.const(c));
    const original = selected.i32[op](lo, hi);
    const fused = fuseSelectedMasks(selected, original, !["full", "sparse", "overlap"].includes(name));
    assert.equal(fused !== original, shouldFold);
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
  for (const name of ["full", "sparse", "xor-disjoint", "xor-same", "or-same", "and-overlap", "and-one"]) {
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
console.log("Merged sign selections and masked Boolean operations matched plain SIMD at every lane width.");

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

const loops = new b.Module();
loops.setFeatures(b.Features.SIMD128);
loops.setMemory(1, 1, "memory");
const int = value => loops.i32.const(value);
const get = index => loops.local.get(index, b.i32);
for (const variant of ["plain", "lanes", "end"]) {
  const signature = b.createType([b.i32, b.i32, b.i32]);
  const func = loops.addFunction(variant, signature, b.i32, [], int(0));
  const counted = offset => loops.i32.popcnt(loops.i32x4.bitmask(
    loops.v128.load(offset, 1, get(0)),
  ));
  const plus = (...terms) => terms.reduce((x, y) => loops.i32.add(x, y));
  const original = last => loops.loop("again", loops.if(loops.i32.ge_u(get(1), int(4)),
    loops.block(null, [
      loops.local.set(2, plus(counted(0), counted(16), counted(32), counted(last), get(2))),
      loops.local.set(0, plus(get(0), int(64))),
      loops.local.set(1, loops.i32.sub(get(1), int(4))),
      loops.br("again"),
    ]),
  ));
  const loop = variant === "plain" ? original(48) : foldWordSignLoop(loops, func, original(48), variant);
  assert.ok(loop, variant);
  if (variant !== "plain") assert.equal(foldWordSignLoop(loops, func, original(49), variant), 0);
  const body = loops.block(null, [
    loop,
    loops.i32.store(0, 4, int(0), get(0)),
    loops.i32.store(4, 4, int(0), get(1)),
    get(2),
  ], b.i32);
  b._BinaryenFunctionSetBody(func, body);
  loops.addFunctionExport(variant, variant);
}
assert.ok(loops.validate());
const { instance: { exports: streams } } = await WebAssembly.instantiate(loops.emitBinary());
const streamBytes = new Uint8Array(streams.memory.buffer);
for (let i = 64; i < 1024; ++i) streamBytes[i] = Math.imul(i, 73) ^ i >>> 3;
for (const ptr of [64, 65, 79, 97, 65536 - 128]) {
  for (const blocks of [0, 1, 3, 4, 5, 7, 8, 9]) {
    if (ptr + (blocks & -4) * 16 > 65536) continue;
    const expected = streams.plain(ptr, blocks, 0x7ffffffc);
    const cursors = streamBytes.slice(0, 8);
    for (const variant of ["lanes", "end"]) {
      assert.equal(streams[variant](ptr, blocks, 0x7ffffffc), expected);
      assert.deepEqual(streamBytes.slice(0, 8), cursors);
    }
  }
}
for (const variant of ["plain", "lanes", "end"]) {
  assert.throws(() => streams[variant](65536 - 63, 4, 0), WebAssembly.RuntimeError);
  assert.throws(() => streams[variant](65536 - 64, 0x10000000, 0), WebAssembly.RuntimeError);
}
loops.dispose();
console.log("Deferred word counts preserved live cursors, wrapping totals, and the 4 GiB fallback.");
