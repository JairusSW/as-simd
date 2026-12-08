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
