import { byteThresholdTable } from "../lib/byte-threshold-table.js";
import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { ByteSetRewriter } from "../lib/byte-set.js";
import { classifyByteRange, classifyFoldedRanges, classifyRotatedByteSet } from "../lib/byte-range.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
const cases = [];
for (const [mask, start, size] of [
  [255, 0, 0],
  [255, 0, 256],
  [255, 250, 12],
  [255, 8, 248],
  [223, 65, 26],
  [192, 128, 1],
  [255, 32, 63],
  [255, 200, 101],
]) {
  const set = Array.from(
    { length: 256 },
    (_, i) => (((i & mask) - start) & 255) < size,
  );
  const classified = classifyByteRange(m, set, () =>
    m.i8x16.splat(m.local.get(0, b.i32)),
  );
  assert.ok(classified);
  const name = "test" + cases.length;
  m.addFunction(name, b.i32, b.i32, [], m.i8x16.bitmask(classified));
  m.addFunctionExport(name, name);
  cases.push(set);
}
assert.equal(
  classifyByteRange(
    m,
    Array.from({ length: 256 }, (_, i) => [0, 31, 59].includes(i)),
    () => 0,
  ),
  0,
);
for (const [start, size, bit, restStart, restSize] of [
  [65, 6, 32, 48, 10],
  [16, 4, 128, 253, 5],
  [8, 2, 64, 100, 3],
]) {
  const inRange = (x, lo, count) => ((x - lo) & 255) < count;
  const set = Array.from(
    { length: 256 },
    (_, x) =>
      inRange(x, start, size) ||
      inRange(x ^ bit, start, size) ||
      inRange(x, restStart, restSize),
  );
  const result = classifyFoldedRanges(m, set, () =>
    m.i8x16.splat(m.local.get(0, b.i32)),
  );
  assert.ok(result);
  const name = "test" + cases.length;
  m.addFunction(name, b.i32, b.i32, [], m.i8x16.bitmask(result));
  m.addFunctionExport(name, name);
  cases.push(set);
}
const { instance } = await WebAssembly.instantiate(m.emitBinary());
for (const [j, set] of cases.entries())
  for (let i = 0; i < 256; i++)
    assert.equal(instance.exports["test" + j](i), set[i] ? 65535 : 0);
m.dispose();
console.log("Masked and wrapping byte ranges matched all 256 input bytes.");

const rotated = new b.Module();
rotated.setFeatures(b.Features.SIMD128);
const patterns = [
  [91, 93, 123, 125],
  [34, 91, 93, 123, 125],
  [27, 29, 251, 253],
  [91, 93, 95, 97, 123, 125, 127, 129],
];
for (const [i, members] of patterns.entries()) {
  const name = "rotated" + i;
  const result = classifyRotatedByteSet(rotated, members, () => rotated.i8x16.splat(rotated.local.get(0, b.i32)));
  assert.ok(result, name);
  rotated.addFunction(name, b.i32, b.i32, [], rotated.i32x4.extract_lane(result, 0));
  rotated.addFunctionExport(name, name);
}
assert.equal(classifyRotatedByteSet(rotated, [1, 4, 9, 22], () => assert.fail("unrepresentable set")), 0);
const { instance: rotatedInstance } = await WebAssembly.instantiate(rotated.emitBinary());
for (const [i, members] of patterns.entries())
  for (let x = 0; x < 256; x++)
    assert.equal(rotatedInstance.exports["rotated" + i](x), members.includes(x) ? -1 : 0);
rotated.dispose();
console.log("Translated byte sets and their singleton exceptions matched every byte.");

const rows = new b.Module();
rows.setFeatures(b.Features.SIMD128);
const tables = [];
for (let rotation = 0; rotation < 16; rotation++) {
  const set = Array.from({ length: 256 }, (_, byte) => {
    const rotated = (byte + rotation) & 255;
    const row = rotated >> 4;
    const edge = row === 15 ? 16 : row;
    return (rotated & 15) < edge === ((row & 1) === 1);
  });
  for (const signsOnly of [false, true]) {
    const classified = byteThresholdTable(
      rows,
      set,
      () => rows.i8x16.splat(rows.local.get(0, b.i32)),
      signsOnly,
    );
    assert.ok(classified);
    const name = "row" + tables.length;
    const result = signsOnly
      ? rows.i8x16.bitmask(classified)
      : rows.i32x4.extract_lane(classified, 0);
    rows.addFunction(name, b.i32, b.i32, [], result);
    rows.addFunctionExport(name, name);
    tables.push({ name, set, signsOnly });
  }
}
assert.equal(
  byteThresholdTable(
    rows,
    Array.from({ length: 256 }, (_, i) => !(i % 2)),
    () => 0,
    true,
  ),
  0,
);
const { instance: rowInstance } = await WebAssembly.instantiate(
  rows.emitBinary(),
);
for (const { name, set, signsOnly } of tables)
  for (let byte = 0; byte < 256; byte++)
    assert.equal(
      rowInstance.exports[name](byte),
      set[byte] ? (signsOnly ? 65535 : -1) : 0,
    );
rows.dispose();
console.log(
  "Rotated threshold tables matched every byte in scalar masks and complete vector lanes.",
);

const sparse = new b.Module();
sparse.setFeatures(b.Features.SIMD128);
sparse.setMemory(1, 1, "memory");
const punctuation = ["{}[],:", "[](){}<>", "+*/%=<>"].map(
  (s) => new Set(Array.from(s, (c) => c.charCodeAt(0))),
);
punctuation.push(new Set([0, 16, 34, 128, 255]));
process.env.AS_SIMD_TARGET = "x64";
process.env.AS_SIMD_ROW_THRESHOLDS = "0";
for (const [i, set] of punctuation.entries()) {
  const mask = [...set]
    .map((k) =>
      sparse.i8x16.bitmask(
        sparse.i8x16.eq(
          sparse.local.get(1, b.v128),
          sparse.v128.const(Array(16).fill(k)),
        ),
      ),
    )
    .reduce((left, right) => sparse.i32.or(left, right));
  const classified = new ByteSetRewriter(sparse).rewrite(mask);
  assert.notEqual(classified, mask);
  sparse.addFunction(
    "sparse" + i,
    b.i32,
    b.i32,
    [b.v128],
    sparse.block(
      null,
      [
        sparse.local.set(1, sparse.v128.load(0, 1, sparse.local.get(0, b.i32))),
        classified,
      ],
      b.i32,
    ),
  );
  sparse.addFunctionExport("sparse" + i, "sparse" + i);
}
assert.match(sparse.emitText(), /i16x8.shr_u/);
assert.match(sparse.emitText(), /v128.xor/);
const {
  instance: { exports: sparseApi },
} = await WebAssembly.instantiate(sparse.emitBinary());
const input = new Uint8Array(sparseApi.memory.buffer, 1, 16);
for (let word = 0; word < 65536; word++) {
  for (let lane = 0; lane < 16; lane += 2) {
    input[lane] = word + lane;
    input[lane + 1] = (word >> 8) - lane;
  }
  for (const [i, set] of punctuation.entries()) {
    let expected = 0;
    for (let lane = 0; lane < 16; lane++)
      if (set.has(input[lane])) expected |= 1 << lane;
    assert.equal(sparseApi["sparse" + i](1), expected);
  }
}
sparse.dispose();
console.log(
  "Sparse byte classifiers matched every adjacent byte pair and rejected colliding nonmembers.",
);

const complements = new b.Module();
complements.setFeatures(b.Features.SIMD128);
complements.setMemory(1, 1, "memory");
for (const end of [0, 1, 63, 127, 128, 129, 191, 192, 254, 255]) {
  for (const form of ["clamped", "xor", "upper"]) {
    const lanes = () => complements.local.get(1, b.v128);
    const k = (n) => complements.i8x16.splat(complements.i32.const(n));
    const lower = complements.i8x16.bitmask(
      complements.i8x16.ge_u(lanes(), k(128)),
    );
    const upper = complements.i8x16.bitmask(
      complements.i8x16.le_u(lanes(), k(end)),
    );
    const between = complements.i32.and(lower, upper);
    const complement = complements.i32.xor(
      complements.i32.const(form === "xor" ? 65535 : -1),
      between,
    );
    const expr =
      form === "clamped"
        ? complements.i32.and(complements.i32.const(65535), complement)
        : complement;
    const rewritten = new ByteSetRewriter(complements).rewrite(expr);
    if (end === 191 && form !== "upper") assert.notEqual(rewritten, expr);
    const name = form + end;
    complements.addFunction(
      name,
      b.i32,
      b.i32,
      [b.v128],
      complements.block(
        null,
        [
          complements.local.set(
            1,
            complements.v128.load(0, 1, complements.local.get(0, b.i32)),
          ),
          rewritten,
        ],
        b.i32,
      ),
    );
    complements.addFunctionExport(name, name);
  }
}
const {
  instance: { exports: inverseApi },
} = await WebAssembly.instantiate(complements.emitBinary());
const mixed = new Uint8Array(inverseApi.memory.buffer, 1, 16);
for (let byte = 0; byte < 256; byte++) {
  for (let i = 0; i < 16; i++) mixed[i] = byte + 37 * i;
  for (const end of [0, 1, 63, 127, 128, 129, 191, 192, 254, 255]) {
    let expected = 0;
    for (let i = 0; i < 16; i++)
      if (mixed[i] < 128 || mixed[i] > end) expected |= 1 << i;
    for (const form of ["xor", "clamped", "upper"])
      assert.equal(
        inverseApi[form + end](1),
        form === "upper" ? expected | -65536 : expected,
      );
  }
}
complements.dispose();
console.log(
  "Complemented predicates preserved every byte classification and all observable upper mask bits.",
);

const clamped = new b.Module();
clamped.setFeatures(b.Features.SIMD128);
clamped.setMemory(1, 1, "memory");
process.env.AS_SIMD_CLAMPED_BYTE_SETS = "1";
const signedByte = byte => byte << 24 >> 24;
const endRanges = [
  ["lt_u", 32, 34, byte => byte < 32, "max_u"],
  ["lt_s", 32, 34, byte => signedByte(byte) < 32, "max_s"],
  ["ge_u", 224, 34, byte => byte >= 224, "min_u"],
  ["ge_s", 96, 34, byte => signedByte(byte) >= 96, "min_s"],
  ["lt_u", 32, 47, byte => byte < 32, undefined],
];
for (const [i, [compare, edge, first, , opcode]] of endRanges.entries()) {
  const name = "clamp" + i;
  const input = () => clamped.local.get(1, b.v128);
  const splat = value => clamped.v128.const(Array(16).fill(value));
  const conditions = clamped.v128.or(clamped.i8x16[compare](input(), splat(edge)),
    clamped.v128.or(clamped.i8x16.eq(input(), splat(first)), clamped.i8x16.eq(input(), splat(92))));
  const func = clamped.addFunction(name, b.i32, b.i32, [b.v128], clamped.i32.const(0));
  const classified = new ByteSetRewriter(clamped).rewrite(conditions, func);
  if (opcode) assert.match(b.emitText(classified), new RegExp("i8x16\\." + opcode));
  else assert.equal(classified, conditions, "colliding clamp sentinel");
  b._BinaryenFunctionSetBody(func, clamped.block(null, [
    clamped.local.set(1, clamped.v128.load(0, 1, clamped.local.get(0, b.i32))),
    clamped.i8x16.bitmask(classified),
  ], b.i32));
  clamped.addFunctionExport(name, name);
}
assert.ok(clamped.validate());
const { instance: { exports: clampApi } } = await WebAssembly.instantiate(clamped.emitBinary());
const lanes = new Uint8Array(clampApi.memory.buffer, 1, 16);
for (let byte = 0; byte < 256; byte++) {
  for (let i = 0; i < lanes.length; ++i) lanes[i] = byte + i * 53;
  for (const [i, [, , first, inRange]] of endRanges.entries()) {
    const expected = lanes.reduce((mask, x, lane) =>
      mask | ((x === first || x === 92 || inRange(x) ? 1 : 0) << lane), 0);
    assert.equal(clampApi["clamp" + i](1), expected);
  }
}
clamped.dispose();
console.log("Clamped signed and unsigned byte ranges matched every lane and rejected a colliding sentinel.");
