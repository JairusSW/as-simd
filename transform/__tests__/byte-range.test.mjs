import { byteThresholdTable } from "../lib/byte-threshold-table.js";
import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { classifyByteRange } from "../lib/byte-range.js";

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
const { instance } = await WebAssembly.instantiate(m.emitBinary());
for (const [j, set] of cases.entries())
  for (let i = 0; i < 256; i++)
    assert.equal(instance.exports["test" + j](i), set[i] ? 65535 : 0);
m.dispose();
console.log("Masked and wrapping byte ranges matched all 256 input bytes.");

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
