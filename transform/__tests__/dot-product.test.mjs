import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fusePairwiseProduct } from "../lib/dot-product.js";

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
