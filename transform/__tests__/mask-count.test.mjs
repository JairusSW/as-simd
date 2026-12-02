import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseMaskCounts } from "../lib/mask-count.js";

import { packedPredicate } from "../lib/packed-predicate.js";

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
