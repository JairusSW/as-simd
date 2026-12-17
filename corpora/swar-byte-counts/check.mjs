import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const edges = files[0] === "--edges";
const batches = files[0] === "--batches";
const cursorState = files[0] === "--cursor-state";
const gatedCursor = files[0] === "--gated-cursor";
const structural = files[0] === "--structural";
if (edges || batches || cursorState || gatedCursor || structural) files.shift();

const letters = value => (value | 32) >= 97 && (value | 32) <= 122 && value < 128;
const digit = value => value >= 48 && value <= 57;
const classifiers = structural ? {
  jsonStructural: value => [123, 125, 91, 93, 44, 58].includes(value),
  sourceBrackets: value => [91, 93, 40, 41, 123, 125, 60, 62].includes(value),
  operatorBytes: value => [43, 42, 47, 37, 61, 60, 62].includes(value),
} : {
  countEscapes: value => value < 32 || value === 34 || value === 92,
  csvSpecials: value => [34, 44, 10, 13].includes(value),
  htmlTextEscapes: value => [38, 60, 62].includes(value),
  uriUnreserved: value => letters(value) || digit(value) || [45, 46, 95, 126].includes(value),
  hexDigits: value => digit(value) || ((value | 32) >= 97 && (value | 32) <= 102),
  dnaCanonical: value => [65, 67, 71, 84].includes(value),
  utf8Codepoints: value => (value & 192) !== 128,
  base64Alphabet: value => letters(value) || digit(value) || value === 43 || value === 47,
  jsonWhitespace: value => [9, 10, 13, 32].includes(value),
  markdownEmphasisMarkers: value => value === 42 || value === 95,
  httpHeaderDelimiters: value => [10, 13, 58].includes(value),
};

for (const file of files) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const capacity = gatedCursor ? 16 * 2177 : batches || cursorState ? 16 * 257 : 512;
  const base = api.__pin(api.__new(capacity + 1, 1)) + 1;
  const bytes = new Uint8Array(api.memory.buffer, base, capacity);
  if (gatedCursor) {
    const dense = [65, 67, 71, 84];
    for (let i = 0; i < bytes.length; ++i)
      bytes[i] = i >= 16384 && i < 32768 || i % 97 === 0 ? dense[i & 3] : 97;
    for (const count of [0, 1, 127, 128, 129, 1023, 1024, 1025, 1151, 1152, 2048, 2177]) {
      const size = count * 16;
      const hits = bytes.subarray(0, size).filter(byte => dense.includes(byte)).length;
      assert.equal(api.gatedCursorState(base, count), (BigInt(size) << 32n) | BigInt(hits + 8));
    }
    const end = api.memory.buffer.byteLength;
    new Uint8Array(api.memory.buffer, end - 128 * 16).fill(84);
    assert.equal(api.gatedCursorState(end - 128 * 16, 128), (2048n << 32n) | 2056n);
    assert.throws(() => api.gatedCursorState(end - 128 * 16 + 1, 128), WebAssembly.RuntimeError);
    continue;
  }
  if (cursorState) {
    for (let index = 0; index < bytes.length; index++)
      bytes[index] = (index * 71 + (index >>> 4)) & 255;
    for (const count of [0, 1, 3, 4, 5, 60, 61, 62, 63, 64, 65, 67, 68, 127, 128, 129, 257]) {
      const size = count * 16;
      const hits = bytes.subarray(0, size).filter(digit).length;
      assert.equal(api.cursorState(base, count), (BigInt(size) << 32n) | BigInt(hits + 1));
    }
    continue;
  }
  if (edges) {
    for (let byte = 0; byte < 256; byte++) {
      bytes.fill(byte, 0, 16);
      assert.equal(api.upperBits(base), byte === 34 ? 16 : 32);
      assert.equal(api.genericRange(base), byte >= 129 && byte <= 237 ? 16 : 0);
      assert.equal(api.truncatesMask(base), byte === 34 ? 32 : 0);
      assert.equal(api.changesInput(base), byte === 34 || byte === 9 ? 16 : 0);
      assert.equal(bytes[0], 9);
      for (let lane = 0; lane < 16; ++lane) {
        for (let i = 0; i < 16; ++i) bytes[i] = (byte * 53 + lane * 41 + i * 71) & 255;
        bytes[lane] = byte;
        const expected = bytes.subarray(0, 16).filter(value =>
          value <= 10 || value === 39 || value === 167 || value >= 245).length;
        assert.equal(api.splitClasses(base), expected, `${file} split classes, byte ${byte}, lane ${lane}`);
        const masked = bytes.subarray(0, 16).filter(value => (value >= 2 && value <= 6) ||
          (value >= 18 && value <= 22)).length;
        assert.equal(api.maskedInterval(base), masked, `${file} masked interval, byte ${byte}, lane ${lane}`);
        const selected = bytes.subarray(0, 16).filter(value => [253, 255, 29, 31, 34].includes(value)).length;
        assert.equal(api.rotatedInverted(base), 32 - selected, `${file} rotated complement, byte ${byte}, lane ${lane}`);
        const high = bytes.subarray(0, 16).filter(value => [219, 221, 251, 253, 162].includes(value)).length;
        assert.equal(api.rotatedHigh(base), high, `${file} high-bit set, byte ${byte}, lane ${lane}`);
        const gated = bytes.subarray(0, 16).filter(value => [137, 138, 141, 160].includes(value)).length;
        assert.equal(api.gatedComplement(base), 32 - gated, `${file} gated complement, byte ${byte}, lane ${lane}`);
      }
    }
    continue;
  }
  for (const [name, test] of Object.entries(classifiers)) {
    assert.equal(api[name](base, 0), 0, name);
    for (let value = 0; value < 256; value++) {
      for (let lane = 0; lane < 16; lane++) {
        for (let i = 0; i < 16; i++) bytes[i] = (value * 71 + lane * 59 + i * 17) & 255;
        bytes[lane] = value;
        const expected = bytes.subarray(0, 16).reduce((sum, byte) => sum + Number(test(byte)), 0);
        assert.equal(api[name](base, 1), expected, `${file} ${name} ${value} at lane ${lane}`);
      }
    }
    if (batches) {
      const hit = bytes.findIndex((_, i) => i < 256 && test(i));
      const miss = bytes.findIndex((_, i) => i < 256 && !test(i));
      bytes.fill(hit);
      for (const count of [63, 64, 65, 127, 128, 129, 257]) {
        assert.equal(api[name](base, count), count * 16, name + " all hits");
      }
      for (let i = 0; i < bytes.length; i += 3) bytes[i] = miss;
      for (const count of [63, 64, 65, 127, 128, 129, 257]) {
        assert.equal(api[name](base, count), count * 16 - Math.ceil(count * 16 / 3), name + " mixed block");
      }
    }
  }
  api.memory.grow(1);
  const edge = api.memory.buffer.byteLength;
  new Uint8Array(api.memory.buffer, edge - 17, 17).fill(255);
  for (const [name, test] of Object.entries(classifiers)) {
    assert.equal(api[name](edge - 16, 1), 16 * Number(test(255)), name);
    assert.throws(() => api[name](edge - 15, 1), WebAssembly.RuntimeError, name);
    if (batches) {
      const start = edge - 64 * 16;
      new Uint8Array(api.memory.buffer, start).fill(255);
      assert.equal(api[name](start, 64), 64 * 16 * Number(test(255)), name + " exact batch");
      assert.throws(() => api[name](start + 1, 64), WebAssembly.RuntimeError, name + " short batch");
    }
  }
}
console.log(cursorState || gatedCursor ? "Final scan pointer, count and postdecrement matched at partial and full batch boundaries." :
  edges ? "Upper mask bits, narrowed masks, generic lanes and original load order matched." :
  "The scalar oracle matched every byte in every lane and short loads trapped.");
