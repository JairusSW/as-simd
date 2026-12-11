import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const imports = { env: { abort() { throw Error("AssemblyScript abort"); } } };
const modules = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), imports);
  api.memory.grow(1);
  return { file, api, bytes: new Uint8Array(api.memory.buffer) };
}));
assert.ok(modules.length >= 2);
const end = modules.map(({ bytes }) => bytes.length);
const fromUtf8 = "utf16_length_from_utf8";
const fromUtf16 = "utf8_length_from_utf16";

function wordLength(buffer) {
  let total = 0;
  for (let i = 0; i < buffer.length; i += 2) {
    const unit = buffer.readUInt16LE(i);
    if (unit < 0x80) total++;
    else if (unit < 0x800) total += 2;
    else if (unit < 0xd800 || unit >= 0xe000) total += 3;
    else {
      if (unit >= 0xdc00 || i + 2 >= buffer.length) return 0;
      i += 2;
      const low = buffer.readUInt16LE(i);
      if (low < 0xdc00 || low >= 0xe000) return 0;
      total += 4;
    }
  }
  return total;
}

function check(input, direction) {
  const width = direction === fromUtf8 ? 1 : 2;
  const expected = width === 2 ? wordLength(input) : input.reduce((n, byte) =>
    n + 1 - Number((byte & 0xc0) === 0x80) + Number((byte & 0xf8) === 0xf0), 0);
  for (const [i, { file, api, bytes }] of modules.entries()) {
    for (const misalign of [0, 1, 7]) {
      const src = end[i] - input.length - misalign;
      bytes.set(input, src);
      assert.equal(api[direction](src, input.length / width), expected, `${file} ${direction} length ${input.length}`);
    }
  }
}

for (const length of [0, 1, 3, 4, 5, 7, 8, 9, 31, 32, 33, 63, 64, 65, 127, 128, 129, 255, 256, 257, 1024, 1025]) {
  for (const byte of [0, 32, 127, 128, 191, 192, 239, 240, 247, 248, 255]) {
    const input = Buffer.alloc(length, 65);
    if (length) input[Math.floor(length * 0.6)] = byte;
    check(input, fromUtf8);
  }
  for (const unit of [0, 0x7f, 0x80, 0x7ff, 0x800, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xe000, 0xffff]) {
    const input = Buffer.alloc(2 * length);
    if (length) {
      const index = Math.floor(length * 0.6);
      input.writeUInt16LE(unit, index * 2);
      if (index + 1 < length && unit >= 0xd800 && unit < 0xdc00) input.writeUInt16LE(0xdc00, (index + 1) * 2);
    }
    check(input, fromUtf16);
  }
}
// Exercise multiple group failures, resumption after a scalar window, and
// exit from the bounded word loop into the original surrogate tail.
const repeated = "a".repeat(333) + "犬🎶" + "b".repeat(222) + "🎵é" + "c".repeat(1400);
check(Buffer.from(repeated.repeat(4)), fromUtf8);
check(Buffer.from(repeated.repeat(4), "utf16le"), fromUtf16);
const lateInvalid = Buffer.from(repeated.repeat(4), "utf16le");
lateInvalid.writeUInt16LE(0xd800, lateInvalid.length - 20);
check(lateInvalid, fromUtf16);
for (const [i, { file, api, bytes }] of modules.entries()) {
  bytes.fill(0, end[i] - 128);
  assert.throws(() => api[fromUtf8](end[i] - 69, 70), WebAssembly.RuntimeError, file);
  assert.throws(() => api[fromUtf16](end[i] - 69, 35), WebAssembly.RuntimeError, file);
  assert.equal(api[fromUtf8](0xffffffff, -1), 0, file);
  assert.equal(api[fromUtf16](0xffffffff, -1), 0, file);
}
console.log("Both directions matched the scalar oracles across group boundaries, unaligned loads and traps.");
