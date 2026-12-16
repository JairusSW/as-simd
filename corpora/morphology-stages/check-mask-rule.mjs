import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { foldStencilMask, rollStencilMask } from "../../transform/lib/stencil-mask.js";

for (const shared of [false, true]) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128 | (shared ? b.Features.Atomics : 0));
  m.setMemory(1, 1, "memory", [], shared);
  const load = (offset, local = 0) => m.v128.load(offset, 1, m.local.get(local, b.i32));
  const lane = m.i8x16;
  const classify = (value, bound = 127) => lane.bitmask(lane.gt_u(value, lane.splat(m.i32.const(bound))));
  const mask = classify(lane.max_u(lane.max_u(load(0), load(1)), load(2)));
  const func = m.addFunction("scan", b.createType([b.i32, b.i32]), b.i32, [], mask);
  assert.equal(foldStencilMask(m, func, mask, "bits") !== mask, !shared);
  assert.equal(foldStencilMask(m, func, mask, "mixed") !== mask, !shared);
  assert.equal(foldStencilMask(m, func, mask, "bits", true), mask);
  if (!shared) {
    for (const unchanged of [
      classify(lane.max_u(lane.max_u(load(0), load(1)), load(2, 1))),
      classify(lane.max_u(lane.max_u(load(0), load(1)), load(3))),
      classify(lane.max_u(lane.max_s(load(0), load(1)), load(2))),
      classify(lane.max_u(lane.max_u(load(0), load(1)), load(2)), 255),
      classify(lane.max_u(lane.max_u(load(0xfffffff0), load(0xfffffff1)), load(0xfffffff2))),
    ]) assert.equal(foldStencilMask(m, func, unchanged, "packed"), unchanged);
  }
  m.dispose();
}
console.log("Stencil mask guards preserved shared memory, distinct bases, unsupported tails, and mixed lane orders.");

const module = new b.Module();
module.setFeatures(b.Features.SIMD128);
module.setMemory(1, 1, "memory");
const cases = [];
for (const width of [8, 16]) {
  const bytes = width / 8;
  const lane = width === 8 ? module.i8x16 : module.i16x8;
  for (const signed of [false, true]) {
    const minimum = signed ? -(2 ** (width - 1)) : 0;
    const maximum = minimum + 2 ** width - 1;
    for (const span of width === 8 ? [2, 4, 8] : [4, 8]) {
      for (const greater of [false, true]) {
        for (const bound of [minimum, minimum + 1, minimum + 2 ** (width - 1) - 1, minimum + 2 ** (width - 1), maximum - 1]) {
          const load = offset => module.v128.load(offset, 1, module.local.get(0, b.i32));
          const max = signed ? lane.max_s : lane.max_u;
          const test = signed ? (greater ? lane.gt_s : lane.le_s) : (greater ? lane.gt_u : lane.le_u);
          const input = max(max(load(0), load(bytes)), load(span));
          const mask = lane.bitmask(test(input, lane.splat(module.i32.const(bound))));
          const name = "mixed" + cases.length;
          const func = module.addFunction(name, b.i32, b.i32, [], mask);
          const lowered = foldStencilMask(module, func, mask, "mixed");
          assert.notEqual(lowered, mask, name);
          b.Function.setBody(func, lowered);
          module.addFunctionExport(name, name);
          cases.push({ bytes, signed, minimum, maximum, span, greater, bound, name });
        }
      }
    }
  }
}
assert.equal(module.validate(), 1);
const { instance: { exports } } = await WebAssembly.instantiate(module.emitBinary());
module.dispose();
const memory = new DataView(exports.memory.buffer);
for (const { bytes, signed, minimum, maximum, span, greater, bound, name } of cases) {
  const start = memory.byteLength - 16 - span;
  const read = (offset) => bytes === 1 ?
    (signed ? memory.getInt8(start + offset) : memory.getUint8(start + offset)) :
    (signed ? memory.getInt16(start + offset, true) : memory.getUint16(start + offset, true));
  let seed = 79;
  const range = maximum - minimum + 1;
  const values = [minimum, maximum, bound, bound + 1, Math.max(minimum, bound - 1)];
  for (let sample = 0; sample < 256; sample++) {
    for (let offset = 0; offset < 16 + span; offset += bytes) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const value = sample % 2 ?
        minimum + ((sample + (seed >>> 16)) % range) : values[(seed >>> 16) % values.length];
      if (bytes === 1) memory.setUint8(start + offset, value);
      else memory.setUint16(start + offset, value, true);
    }
    let expected = 0;
    for (let i = 0; i < 16 / bytes; i++) {
      const offset = i * bytes;
      const value = Math.max(read(offset), read(offset + bytes), read(offset + span));
      if (greater ? value > bound : value <= bound) expected |= 1 << i;
    }
    assert.equal(exports[name](start), expected, name);
  }
  assert.throws(() => exports[name](start + 1), WebAssembly.RuntimeError, name);
}
console.log("Mixed stencil tails matched signed/unsigned byte and halfword oracles at exact read limits.");

for (const [name, columns, sameBase, mixed, expected] of [
  ["separate", [0, 1, 2], false, false, true],
  ["fixed pitch", [64, 65, 66], true, false, true],
  ["missing tap", [0, 2], false, false, false],
  ["different stride", [0, 2, 4], false, false, false],
  ["mixed extrema", [0, 1, 2], false, true, false],
]) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const lane = m.i8x16;
  const ptr = index => m.local.get(index, b.i32);
  const row = (base, offsets, operation) => offsets.map(offset => m.v128.load(offset, 1, ptr(base))).reduce(operation);
  const input = lane.max_u(row(1, [0, 1, 2], lane.max_u),
    row(sameBase ? 1 : 2, columns, mixed ? lane.min_u : lane.max_u));
  const bits = lane.bitmask(lane.gt_u(input, lane.splat(m.i32.const(70))));
  const body = [m.i32.store16(0, 1, ptr(0), bits),
    m.local.set(0, m.i32.add(ptr(0), m.i32.const(2))),
    m.local.set(1, m.i32.add(ptr(1), m.i32.const(16)))];
  if (!sameBase) body.push(m.local.set(2, m.i32.add(ptr(2), m.i32.const(16))));
  const fn = m.addFunction("rectangle", b.createType([b.i32, b.i32, b.i32, b.i32, b.i32]), b.none, [], m.nop());
  const result = rollStencilMask(m, fn, body, 3, 4, "rect", "rows");
  assert.equal(Boolean(result), expected, name);
  if (result) {
    b.Function.setBody(fn, result);
    assert.ok(m.validate(), name);
  }
  m.dispose();
}
console.log("Rectangle guards accepted fixed and independent rows and rejected incomplete or mixed rectangles.");

for (const scratch of [1, 3, 5]) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const ptr = index => m.local.get(index, b.i32);
  const lane = m.i8x16;
  const columns = [0, 1, 2].map(offset => lane.max_u(
    m.v128.load(0, 1, m.i32.add(ptr(1), m.local.tee(scratch, m.i32.const(offset), b.i32))),
    m.v128.load(0, 1, m.i32.add(ptr(2), ptr(scratch)))));
  const bits = lane.bitmask(lane.gt_u(columns.reduce(lane.max_u), lane.splat(m.i32.const(70))));
  const body = [m.i32.store16(0, 1, ptr(0), bits),
    m.local.set(0, m.i32.add(ptr(0), m.i32.const(2))),
    m.local.set(1, m.i32.add(ptr(1), m.i32.const(16))),
    m.local.set(2, m.i32.add(ptr(2), m.i32.const(16)))];
  const fn = m.addFunction("rectangleWithScratch", b.createType([b.i32, b.i32, b.i32, b.i32, b.i32]),
    b.none, [b.i32], m.nop());
  assert.equal(Boolean(rollStencilMask(m, fn, body, 3, 4, "rect", "rows")), scratch === 5);
  m.dispose();
}
