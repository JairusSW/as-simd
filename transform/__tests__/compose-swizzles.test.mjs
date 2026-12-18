import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { composeSwizzles } from "../lib/bounded-swizzle.js";
import { foldByteMap } from "../lib/byte-map-chain.js";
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
const mask = identity.map(i => i % 4 === 3 ? 0 : 255);
const flip = identity.map(i => i * 13);
const fill = identity.map(i => i * 9);
const route = identity.map(i => i % 4 === 3 ? i + 16 : (i & ~3) + (2 - (i & 3)));
function mapInput(input, constant = false) {
  const clear = m.v128.and(input, m.v128.const(constant ? mask.map(() => 0) : mask));
  const change = m.v128.xor(clear, m.v128.const(flip));
  return m.i8x16.shuffle(change, m.v128.const(fill), route);
}
for (const [name, input, constant] of [
  ["mixed", () => m.call("input", [], b.v128), false],
  ["constantMap", () => m.call("input", [], b.v128), true],
  ["constantTrap", () => m.v128.load(0, 1, m.i32.const(65535)), true],
]) {
  const original = mapInput(input(), constant);
  const folded = foldByteMap(m, original);
  assert.notEqual(folded, original, name);
  m.addFunction(name, b.none, b.none, [], m.v128.store(16, 1, m.i32.const(0), folded));
  m.addFunctionExport(name, name);
}
const effectful = m.i8x16.shuffle(mapInput(m.call("input", [], b.v128)),
  m.v128.load(0, 1, m.i32.const(65535)), identity);
assert.equal(foldByteMap(m, effectful), effectful);
const captured = m.local.get(0, b.v128);
const repeat = m.i8x16.shuffle(mapInput(captured), m.local.get(0, b.v128), route);
assert.notEqual(foldByteMap(m, repeat), repeat);
const tee = m.local.tee(0, m.call("input", [], b.v128), b.v128);
const fromTee = m.i8x16.shuffle(mapInput(tee), m.local.get(0, b.v128), route);
const saved = foldByteMap(m, fromTee);
assert.notEqual(saved, fromTee);
m.addFunction("saved", b.none, b.none, [b.v128], m.block(null, [
  m.v128.store(16, 1, m.i32.const(0), saved),
  m.v128.store(32, 1, m.i32.const(0), m.local.get(0, b.v128)),
]));
m.addFunctionExport("saved", "saved");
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
for (const constant of [false, true]) {
  for (let offset = 0; offset < 256; ++offset) {
    const source = identity.map(i => (offset + i * 37) & 255);
    bytes.set(source, 0);
    api[constant ? "constantMap" : "mixed"]();
    const mapped = source.map((value, lane) => (value & (constant ? 0 : mask[lane])) ^ flip[lane]);
    assert.deepEqual([...bytes.subarray(16, 32)], route.map(i => i < 16 ? mapped[i] : fill[i - 16]));
  }
}
assert.throws(() => api.constantTrap(), WebAssembly.RuntimeError);
const source = identity.map(i => i ^ 15);
bytes.set(source, 0);
api.saved();
const mapped = route.map(i => i < 16 ? (source[i] & mask[i]) ^ flip[i] : fill[i - 16]);
assert.deepEqual([...bytes.subarray(16, 32)], route.map(i => i < 16 ? mapped[i] : source[i - 16]));
assert.deepEqual([...bytes.subarray(32, 48)], source);
assert.equal(api.leftOnly(), maps.length + 516);
console.log(
  "Composed strict swizzles matched every index and evaluated the input once.",
);
