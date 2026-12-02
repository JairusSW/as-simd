import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { optimizeSwarExpressions } from "../lib/swar.js";

for (const width of [32, 64]) for (const wrongMask of [false, true]) {
  const t = "i" + width, full = (1n << BigInt(width)) - 1n;
  const constant = n => `(${t}.const ${BigInt.asIntN(width, BigInt(n))})`;
  const read = "(local.get $x)";
  const shift = n => `(${t}.shr_u ${read} ${constant(n)})`;
  const and = (value, mask) => `(${t}.and ${value} ${constant(mask)})`;
  const tee = value => `(local.tee $x ${value})`;
  const bits = tee("(call $input (local.get $word))");
  const pairs = tee(`(${t}.sub ${bits} ${and(shift(1), full / 3n)})`);
  const fours = tee(`(${t}.add ${and(pairs, full / 5n)} ${and(shift(2), full / 5n)})`);
  const bytes = tee(and(`(${t}.add ${fours} ${shift(4)})`, full / 17n + BigInt(wrongMask)));
  const wat = `(module (global $calls (export "calls") (mut i32) (i32.const 0))
    (global $last (export "last") (mut ${t}) ${constant(0)})
    (func $input (param ${t}) (result ${t})
      (global.set $calls (i32.add (global.get $calls) (i32.const 1))) (local.get 0))
    (func (export "count") (param $word ${t}) (result ${t}) (local $x ${t}) (local $sum ${t})
      (local.set $sum (${t}.shr_u (${t}.mul ${bytes} ${constant(full / 255n)}) ${constant(width - 8)}))
      (global.set $last ${read}) (local.get $sum)))`;
  const m = b.parseText(wat);
  m.setFeatures(b.Features.MutableGlobals);
  const baseline = (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  optimizeSwarExpressions(m);
  assert.equal(m.emitText().includes(t + ".popcnt"), !wrongMask);
  assert.ok(m.validate());
  const candidate = (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  for (let i = 0n; i < 1024n; ++i) {
    const n = BigInt.asUintN(width, i * 0xabcde00987654321n);
    const x = width === 32 ? Number(n) : n;
    assert.equal(candidate.count(x), baseline.count(x));
    assert.equal(candidate.last.value, baseline.last.value);
    assert.equal(candidate.calls.value, Number(i + 1n));
  }
  m.dispose();
}
