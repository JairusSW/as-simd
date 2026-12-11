import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { composeSwizzles } from "../lib/bounded-swizzle.js";
import { selectOneInputSwizzle } from "../lib/byte-rotate.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128 | b.Features.MutableGlobals);
m.setMemory(1, 1, "memory");
m.addGlobal("calls", b.i32, true, m.i32.const(0));
m.addFunction(
  "input",
  b.none,
  b.v128,
  [],
  m.block(
    null,
    [
      m.global.set(
        "calls",
        m.i32.add(m.global.get("calls", b.i32), m.i32.const(1)),
      ),
      m.v128.load(0, 1, m.i32.const(0)),
    ],
    b.v128,
  ),
);
const identity = Array.from({ length: 16 }, (_, i) => i);
const reverse = identity.toReversed();
const maps = [
  [reverse, reverse],
  [identity.map(() => 255), reverse],
];
for (let base = 0; base < 256; base += 16) {
  const indices = identity.map((i) => i + base);
  maps.push(
    [indices, reverse],
    [reverse, indices],
    [indices, reverse, reverse, identity],
  );
}
for (const [n, masks] of maps.entries()) {
  let expr = m.call("input", [], b.v128);
  for (const mask of masks) expr = m.i8x16.swizzle(expr, m.v128.const(mask));
  const changed = composeSwizzles(m, expr);
  assert.ok(changed);
  const name = "case" + n;
  m.addFunction(
    name,
    b.none,
    b.i32,
    [],
    m.block(
      null,
      [
        m.v128.store(0, 1, m.i32.const(16), changed),
        m.global.get("calls", b.i32),
      ],
      b.i32,
    ),
  );
  m.addFunctionExport(name, name);
}
const dynamic = m.i8x16.swizzle(
  m.call("input", [], b.v128),
  m.v128.load(0, 1, m.i32.const(32)),
);
assert.equal(
  composeSwizzles(m, m.i8x16.swizzle(dynamic, m.v128.const(reverse))),
  0,
);
const unusedTrap = m.i8x16.shuffle(m.call("input", [], b.v128), m.v128.load(0, 1, m.i32.const(65536)), reverse);
assert.equal(selectOneInputSwizzle(m, unusedTrap), unusedTrap);
const dedicatedRotate = m.i8x16.shuffle(m.call("input", [], b.v128), m.v128.const(identity),
  identity.map(i => (i & ~3) | ((i + 2) & 3)));
assert.equal(selectOneInputSwizzle(m, dedicatedRotate), dedicatedRotate);
for (const rightOnly of [false, true]) {
  const input = m.call("input", [], b.v128);
  const inert = m.v128.const(identity);
  const original = rightOnly ? m.i8x16.shuffle(inert, input, reverse.map(i => i + 16)) :
    m.i8x16.shuffle(input, inert, reverse);
  const selected = selectOneInputSwizzle(m, original);
  assert.notEqual(selected, original);
  const name = rightOnly ? "rightOnly" : "leftOnly";
  m.addFunction(name, b.none, b.i32, [], m.block(null, [
    m.v128.store(0, 1, m.i32.const(16), selected),
    m.global.get("calls", b.i32),
  ], b.i32));
  m.addFunctionExport(name, name);
}
assert.ok(m.validate());
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(m.emitBinary());
m.dispose();
const bytes = new Uint8Array(api.memory.buffer);
bytes.set(identity.map((x) => x + 3));
for (const [n, masks] of maps.entries()) {
  let expected = Array.from(bytes.subarray(0, 16));
  for (const mask of masks) expected = mask.map((i) => expected[i] ?? 0);
  assert.equal(api["case" + n](), n + 1);
  assert.deepEqual(Array.from(bytes.subarray(16, 32)), expected);
}
assert.equal(api.leftOnly(), maps.length + 1);
assert.deepEqual(Array.from(bytes.subarray(16, 32)), reverse.map(i => i + 3));
assert.equal(api.rightOnly(), maps.length + 2);
assert.deepEqual(Array.from(bytes.subarray(16, 32)), reverse.map(i => i + 3));
console.log(
  "Composed strict swizzles matched every index and evaluated the input once.",
);
