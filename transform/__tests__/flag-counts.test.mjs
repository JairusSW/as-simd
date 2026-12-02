import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { optimizeSwarExpressions } from "../lib/swar.js";

for (const width of [32, 64]) {
  const type = "i" + width;
  const all = (1n << BigInt(width)) - 1n;
  for (const lane of [8, 16, 32].filter((n) => n < width)) {
    const ones = all / ((1n << BigInt(lane)) - 1n);
    for (const [op, amount, mask, multiplier, shift, matches] of [
      ["shr_u", lane - 1, ones, ones, width - lane, true],
      ["shl", width + 3, ones ^ 1n, ones, width - lane, true],
      ["shr_u", 4, ones | 2n, ones, width - lane, false],
      ["shr_u", 1, ones, ones + 2n, width - lane, false],
      ["shr_u", 3, ones, ones, width - lane - 1, false],
    ]) {
      const wat = `(module (func (export "count") (param ${type}) (result ${type})
        (${type}.shr_u (${type}.mul (${type}.and
          (${type}.${op} (local.get 0) (${type}.const ${amount}))
          (${type}.const ${mask})) (${type}.const ${multiplier}))
          (${type}.const ${shift}))))`;
      const m = binaryen.parseText(wat);
      const compile = () =>
        new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports
          .count;
      const before = compile();
      optimizeSwarExpressions(m);
      assert.equal(m.emitText().includes(type + ".popcnt"), matches);
      const after = compile();
      // Exhaust all combinations of the selected source bits, with surrounding noise.
      let noise = all;
      for (let pattern = 0; pattern < 1 << (width / lane); pattern++) {
        let flags = 0n;
        for (let i = 0; i < width / lane; i++) {
          flags |= BigInt((pattern >> i) & 1) << BigInt(i * lane);
        }
        const n = BigInt(amount % width);
        const source = op === "shr_u" ? flags << n : flags >> n;
        const positions = op === "shr_u" ? ones << n : ones >> n;
        noise = (noise * 6364136223846793005n + 1n) & all;
        const input = (source | (noise & ~positions)) & all;
        const x = width === 32 ? Number(input) : input;
        assert.equal(after(x), before(x));
      }
      m.dispose();
    }
  }
}

for (const op of ["and", "or", "xor"]) {
  for (const outerShift of [7, 12]) {
    const wat = `(module (func (export "count") (param i32 i32) (result i32)
      (i32.shr_u (i32.mul (i32.and (i32.${op}
        (i32.xor (i32.shr_u (local.get 0) (i32.const ${outerShift})) (i32.const -1))
        (i32.shr_u (local.get 1) (i32.const 6)))
        (i32.const 16843009)) (i32.const 16843009)) (i32.const 24))))`;
    const m = binaryen.parseText(wat);
    const compile = () =>
      new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports
        .count;
    const before = compile();
    optimizeSwarExpressions(m);
    assert.equal(m.emitText().includes("i32.shl"), outerShift === 7);
    const after = compile();
    for (let i = 0; i < 256; i++) {
      const x = Math.imul(i, 0x01020408);
      const y = Math.imul(255 - i, 0x10203041);
      assert.equal(after(x, y), before(x, y));
    }
    m.dispose();
  }
}
