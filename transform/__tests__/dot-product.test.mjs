import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseHalfwordFields, fusePairwiseProduct } from "../lib/dot-product.js";

const m = new b.Module();
const input = m.local.get(0, b.v128);
const variants = [
  [m.i16x8.extend_low_i8x16_s(input), -128, 127],
  [m.i16x8.extend_high_i8x16_u(input), 0, 255],
  [input, -32768, 32767],
  [m.i16x8.splat(m.i32.const(-1)), -1, -1],
  [m.i16x8.splat(m.i32.const(1)), 1, 1],
];
for (const [left, lmin, lmax] of variants) {
  for (const [right, rmin, rmax] of variants) {
    for (const signed of [true, false]) {
      const product = m.i16x8.mul(left, right);
      const original = signed
        ? m.i32x4.extadd_pairwise_i16x8_s(product)
        : m.i32x4.extadd_pairwise_i16x8_u(product);
      const fused = fusePairwiseProduct(
        m,
        b.getExpressionInfo(original),
        original,
      );
      const preserved = [lmin, lmax].every((l) =>
        [rmin, rmax].every((r) => {
          const bits = (l * r) & 65535;
          return (signed ? (bits << 16) >> 16 : bits) === l * r;
        }),
      );
      assert.equal(fused !== original, preserved);
      if (preserved)
        assert.equal(b.getExpressionInfo(fused).op, b.DotSVecI16x8ToVecI32x4);
    }
  }
}
m.dispose();
console.log(
  "Dot product fusion preserved signed and unsigned intermediate overflow semantics.",
);

const fields = new b.Module();
fields.setFeatures(b.Features.SIMD128);
const word = value => fields.i32x4.splat(fields.i32.const(value));
const field = (half, bit, mask, local) => {
  const source = fields.local.get(local, b.v128);
  const lane = half ? fields.i32x4.shr_u(source, fields.i32.const(16)) : source;
  const masked = fields.v128.and(lane, word(mask));
  return bit ? fields.i32x4.shl(masked, fields.i32.const(bit)) : masked;
};
for (const [name, combine, left, right, eligible] of [
  ["surrogates", fields.v128.or, [0, 10, 0x3ff, 1], [1, 0, 0x3ff, 1], true],
  ["reversed", fields.v128.xor, [1, 8, 0x7ff, 1], [0, 0, 0xff, 1], true],
  ["carry", fields.i32x4.add, [0, 5, 0x7fff, 1], [1, 0, 0x7fff, 1], true],
  ["overlap", fields.v128.or, [0, 2, 0x3ff, 1], [1, 0, 0x3ff, 1], false],
  ["signed", fields.v128.or, [0, 12, 0xffff, 1], [1, 0, 0xfff, 1], false],
  ["largeWeight", fields.v128.or, [0, 15, 0x3ff, 1], [1, 0, 0x3ff, 1], false],
  ["differentInput", fields.v128.or, [0, 10, 0x3ff, 1], [1, 0, 0x3ff, 2], false],
]) {
  const original = combine(field(...left), field(...right));
  const fused = fuseHalfwordFields(fields, fields.copyExpression(original));
  assert.equal(b.getExpressionInfo(fused).op === b.DotSVecI16x8ToVecI32x4, eligible, name);
  for (const [suffix, body] of [["Ref", original], ["Opt", fused]]) {
    const fn = name + suffix;
    fields.addFunction(fn, b.i32, b.i32, [b.v128, b.v128], fields.block(null, [
      fields.local.set(1, fields.i32x4.splat(fields.local.get(0, b.i32))),
      fields.local.set(2, word(-1)),
      fields.i32x4.extract_lane(body, 0),
    ], b.i32));
    fields.addFunctionExport(fn, fn);
  }
}
assert.ok(fields.validate());
const { instance: { exports: api } } = await WebAssembly.instantiate(fields.emitBinary());
const samples = [0, 1, 0x3ff, 0x400, 0x7ff, 0x7fff, 0x8000, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xffff];
for (const a of samples) for (const c of samples) {
  const word = a | (c << 16);
  for (const key of Object.keys(api).filter(name => name.endsWith("Opt"))) {
    assert.equal(api[key](word), api[key.replace(/Opt$/, "Ref")](word), key);
  }
}
fields.dispose();
console.log("Halfword field packing matched the original operations on signed and unsigned boundaries.");
