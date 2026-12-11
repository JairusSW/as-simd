import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { shareByteThreshold, SignTests } from "../lib/threshold-reduction.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");

const ptr = () => m.local.get(0, b.i32);
const get = (i) => m.local.get(i, b.v128);
const mask = () => m.i8x16.splat(m.i32.const(244));
const zero = () => m.i32.const(0);
const pair = (a, c) => m.i8x16.max_u(a, c);

function make(name, share, fallsThrough) {
  const a = m.local.tee(1, m.v128.load(0, 1, ptr()), b.v128);
  const c = m.local.tee(2, m.v128.load(16, 1, ptr()), b.v128);
  const ascii = m.if(
    m.i32.eq(m.i8x16.bitmask(m.v128.or(a, c)), zero()),
    fallsThrough
      ? m.local.set(2, m.i8x16.splat(m.i32.const(255)))
      : m.return(m.i32.const(7)),
  );
  const invalid = m.if(
    m.v128.any_true(m.i8x16.sub_saturate_u(pair(get(1), get(2)), mask())),
    m.return(m.i32.const(-1)),
  );
  const fn = m.addFunction(
    name,
    b.i32,
    b.i32,
    [b.v128, b.v128],
    m.block(null, [ascii, invalid, zero()], b.i32),
  );
  m.addFunctionExport(name, name);
  if (share)
    assert.equal(shareByteThreshold(m, fn, ascii, invalid), !fallsThrough);
}
make("baseline", false, false);
make("shared", true, false);
make("fallthrough", true, true);

for (const [width, lane] of [
  [1, m.i8x16],
  [2, m.i16x8],
  [4, m.i32x4],
  [8, m.i64x2],
]) {
  const bitmask = () => lane.bitmask(m.v128.load(0, 1, ptr()));
  const tests = [
    m.i32.eqz(bitmask()),
    m.i32.eq(zero(), bitmask()),
    m.i32.ne(bitmask(), zero()),
  ];
  tests.forEach((expr, index) => {
    const name = "sign" + width + "_" + index;
    m.addFunction(name, b.i32, b.i32, [], expr);
    m.addFunctionExport(name, name);
  });
}
const signs = new SignTests(m);
signs.run();
assert.equal(signs.rewrites, 15);
assert.ok(m.validate());
const e = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary()))
  .exports;
m.dispose();

const memory = new Uint8Array(e.memory.buffer);
for (let position = 0; position < 32; position++) {
  for (let x = 0; x < 256; x++) {
    memory.fill(2, 0, 32);
    memory[position] = x;
    const expected = x > 244 ? -1 : x < 128 ? 7 : 0;
    assert.equal(e.baseline(0), expected);
    assert.equal(e.shared(0), expected);
    assert.equal(e.fallthrough(0), x > 244 || x < 128 ? -1 : 0);
  }
}
for (let pattern = 0; pattern < 65536; pattern++) {
  for (let byte = 0; byte < 16; byte++)
    memory[byte] = 3 | (((pattern >>> byte) & 1) << 7);
  for (const width of [1, 2, 4, 8]) {
    let seen = false;
    for (let byte = width - 1; byte < 16; byte += width)
      seen ||= (memory[byte] & 128) !== 0;
    assert.equal(e["sign" + width + "_0"](0), Number(!seen));
    assert.equal(e["sign" + width + "_1"](0), Number(!seen));
    assert.equal(e["sign" + width + "_2"](0), Number(seen));
  }
}
console.log(
  "Threshold sharing preserved fallthrough behavior and sign tests matched every bit pattern.",
);

const text = new b.Module();
text.setFeatures(b.Features.SIMD128);
text.setMemory(1, 1, "memory");
const load = () => text.v128.load(0, 1, text.local.get(0, b.i32));
const positive = () => text.i8x16.gt_u(load(), text.i8x16.splat(text.i32.const(32)));
const equal16 = () => text.i16x8.eq(load(), text.i16x8.splat(text.i32.const(0x3001)));
const predicateMask = () => text.i8x16.bitmask(positive());
const raw = () => text.i8x16.bitmask(load());
function addTextTest(name, locals, body) {
  text.addFunction(name, b.i32, b.i32, locals, body);
  text.addFunctionExport(name, name);
}
addTextTest("direct", [], text.select(predicateMask(), text.i32.const(11), text.i32.const(12)));
addTextTest("wider", [], text.i32.eqz(text.i8x16.bitmask(equal16())));
addTextTest("narrower", [], text.if(text.i16x8.bitmask(positive()),
  text.i32.const(1), text.i32.const(0)));
addTextTest("numerical", [], predicateMask());
addTextTest("raw", [], text.if(raw(), text.i32.const(1), text.i32.const(0)));
addTextTest("lazy", [b.i32], text.block(null, [
  text.local.set(1, text.i32.const(-1)),
  text.block("hit", [
    text.br("hit", text.local.tee(1, predicateMask(), b.i32)),
  ]),
  text.local.get(1, b.i32),
], b.i32));
addTextTest("valueBreak", [b.i32], text.block("withValue", [
  text.drop(text.br("withValue", text.local.tee(1, predicateMask(), b.i32), text.i32.const(23))),
  text.local.get(1, b.i32),
], b.i32));
const lazy = new SignTests(text, "lazy");
lazy.run();
assert.equal(lazy.rewrites, 3);
assert.ok(text.validate());
const t = new WebAssembly.Instance(new WebAssembly.Module(text.emitBinary())).exports;
text.dispose();
const input = new Uint8Array(t.memory.buffer);
input.fill(1, 0, 16);
for (let pos = 0; pos < 16; pos++) {
  input[pos] = 48;
  assert.equal(t.direct(0), 11);
  assert.equal(t.wider(0), pos % 2 === 0 ? 1 : 0);
  assert.equal(t.narrower(0), pos % 2);
  assert.equal(t.raw(0), 0);
  assert.equal(t.numerical(0), 1 << pos);
  assert.equal(t.lazy(0), 1 << pos);
  assert.equal(t.valueBreak(0), 23);
  input[pos] = 1;
}
assert.equal(t.direct(0), 12);
assert.equal(t.lazy(0), 0);
assert.equal(t.valueBreak(0), 0);
assert.throws(() => t.lazy(input.length - 15), WebAssembly.RuntimeError);
console.log("Boolean tests respected lane widths, preserved numeric masks, and deferred branch masks safely.");
