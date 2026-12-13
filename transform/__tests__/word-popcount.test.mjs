import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { optimizeSwarExpressions } from "../lib/swar.js";
import { WordByteReduction } from "../lib/word-byte-reduction.js";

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

for (const schedule of ["pair", "packed", "reversed", "unknown"]) {
  const leftMask = schedule === "unknown" ? "0xff80808080808080" : "0x8080808080808080";
  const first = `(i64.and (call $observe (local.get 0) (i32.const 2)) (i64.const ${leftMask}))`;
  const second = "(i64.and (call $observe (local.get 1) (i32.const 3)) (i64.const 0x8080808080808080))";
  const shift = `(i64.shr_u ${second} (i64.const 1))`;
  const count = schedule === "packed" ? `(i64.popcnt (i64.or ${first} ${shift}))` :
    schedule === "reversed" ? `(i64.popcnt (i64.or ${shift} ${first}))` :
    `(i64.add (i64.popcnt ${first}) (i64.popcnt ${second}))`;
  const m = b.parseText(`(module
    (global $order (export "order") (mut i32) (i32.const 0))
    (func $observe (param i64 i32) (result i64)
      (global.set $order (i32.add (i32.mul (global.get $order) (i32.const 10)) (local.get 1)))
      (local.get 0))
    (func (export "count") (param i64 i64) (result i64)
      (global.set $order (i32.const 0)) ${count}))`);
  m.setFeatures(b.Features.MutableGlobals);
  const plain = (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  const pass = new WordByteReduction(m);
  pass.run();
  assert.equal(pass.rewrites, schedule === "unknown" ? 0 : 1);
  assert.ok(m.validate());
  const optimized = (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  const flags = 0x8080808080808080n;
  for (const [a, c] of [[flags, flags], [0n, 0n], [flags, 0n], [0n, flags], [0x008001ffn, 0x807fffn]]) {
    assert.equal(optimized.count(a, c), plain.count(a, c), schedule);
    assert.equal(optimized.order.value, schedule === "reversed" ? 32 : 23, schedule);
  }
  m.dispose();
}
