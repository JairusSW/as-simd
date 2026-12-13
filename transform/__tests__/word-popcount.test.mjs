import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { optimizeSwarExpressions } from "../lib/swar.js";
import { BatchByteCounts, WordByteReduction } from "../lib/word-byte-reduction.js";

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

for (const width of [1, 4, "compact", "compact2", "compact4"]) {
  const body = `(module
    (memory (export "memory") 1)
    (func (export "scan") (param $cursor i32) (param $left i32) (result i32)
      (local $previous i32) (local $sum i32) (local $scratch i64)
      (loop $scan
        (local.set $left (i32.sub (local.tee $previous (local.get $left)) (i32.const 1)))
        (if (local.get $previous) (then
          (local.set $sum (i32.add (local.get $sum)
            (i32.sub (i32.const 16) (i32.wrap_i64
              (i64.add
                (i64.popcnt (i64.and (i64.load (local.get $cursor)) (i64.const 0x8080808080808080)))
                (i64.popcnt (i64.and (local.tee $scratch (i64.load offset=8 (local.get $cursor)))
                  (i64.const 0x8080808080808080))))))))
          (local.set $cursor (i32.add (local.get $cursor) (i32.const 16)))
          (br $scan))))
      (i32.store (i32.const 0) (local.get $left))
      (i32.store (i32.const 4) (local.get $previous))
      (i32.store (i32.const 8) (local.get $cursor))
      (i64.store (i32.const 12) (local.get $scratch))
      (local.get $sum)))`;
  const m = b.parseText(body);
  const plain = (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  const pass = new BatchByteCounts(m, width);
  pass.run();
  assert.equal(pass.rewrites, 1);
  assert.ok(m.validate());
  const optimized = (await WebAssembly.instantiate(m.emitBinary())).instance.exports;
  for (const api of [plain, optimized]) {
    const bytes = new Uint8Array(api.memory.buffer);
    for (let i = 20; i < bytes.length; ++i) bytes[i] = i * 19 + 7;
  }
  for (const size of [0, 1, 63, 64, 65, 127, 128, 129]) {
    const start = 65536 - Math.max(16, size * 16);
    assert.equal(optimized.scan(start, size), plain.scan(start, size));
    assert.deepEqual(new Uint8Array(optimized.memory.buffer, 0, 20),
      new Uint8Array(plain.memory.buffer, 0, 20));
    if (size > 0) {
      assert.throws(() => optimized.scan(start + 1, size), WebAssembly.RuntimeError);
      assert.throws(() => plain.scan(start + 1, size), WebAssembly.RuntimeError);
    }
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
