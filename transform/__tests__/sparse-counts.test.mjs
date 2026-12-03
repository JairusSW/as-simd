import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { SparseCounts } from "../lib/sparse-counts.js";

const gather = index => `(i32.wrap_i64 (i64.shr_u (i64.mul
  (i64.and (call $read (i32.const ${index})) (i64.const 0x8080808080808080))
  (i64.const 0x0002040810204081)) (i64.const 56)))`;
const bits = [0, 1, 2, 3].map(i => `(i32.shl ${gather(i)} (i32.const ${8 * i}))`);
const wat = `(module (import "env" "read" (func $read (param i32) (result i64)))
  (func (export "count") (result i32) (i32.popcnt (i32.and
    (i32.xor (i32.or (i32.or ${bits[0]} ${bits[1]}) (i32.or ${bits[2]} ${bits[3]})) (i32.const -1))
    (i32.const 0xb795e1ac)))))`;
const module = binaryen.parseText(wat);
const calls = [];
const words = [0n, 0n, 0n, 0n];
const imports = { env: { read(i) { calls.push(i); return words[i]; } } };
const instantiate = () => new WebAssembly.Instance(new WebAssembly.Module(module.emitBinary()), imports).exports;
const plain = instantiate();
const pass = new SparseCounts(module);
pass.run();
assert.equal(pass.replacements, 1);
assert.ok(module.validate());
const sparse = instantiate();
function compare() {
  calls.length = 0;
  const expected = plain.count();
  assert.deepEqual(calls.splice(0), [0, 1, 2, 3]);
  assert.equal(sparse.count(), expected);
  assert.deepEqual(calls, [0, 1, 2, 3]);
}
for (let bit = 0; bit < 256; bit++) {
  words.fill(0n);
  words[bit >>> 6] = 1n << BigInt(bit % 64);
  compare();
}
for (let i = 0; i < 256; i++) {
  for (let j = 0; j < 4; j++)
    words[j] = BigInt.asUintN(64, (words[j] + BigInt(i + j + 1)) * 6364136223846793005n);
  compare();
}
module.dispose();

for (const earlyExit of [false, true]) {
  const block = earlyExit
    ? `(block $done (result i32) (drop (br_if $done (i32.const 5) (local.get 0))) ${gather(1)})`
    : `(block (result i32) (drop (call $read (i32.const 2))) ${gather(1)})`;
  const m = binaryen.parseText(`(module (import "env" "read" (func $read (param i32) (result i64)))
    (func (export "count") (param i32) (result i32) (i32.popcnt (i32.or ${gather(0)} ${block}))))`);
  const build = () => new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary()), imports).exports;
  const original = build();
  const pass = new SparseCounts(m);
  pass.run();
  assert.equal(pass.replacements, earlyExit ? 0 : 1);
  assert.ok(m.validate());
  const optimized = build();
  for (const select of [0, 1]) {
    calls.length = 0;
    const expected = original.count(select);
    const trace = calls.splice(0);
    assert.equal(optimized.count(select), expected);
    assert.deepEqual(calls, trace);
  }
  m.dispose();
}
