import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, ...selected] = process.argv.slice(2);
const profiles = selected.length ? selected : ["plain", "control", "hybrid", "hybrid-mask", "hand"];
for (const profile of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const input = base + 1;
  const data = new DataView(api.memory.buffer);
  for (let i = 0; i < 48; ++i) data.setUint16(input + 2 * i, 48 + i % 10, true);
  for (let i = 0; i < 48; ++i)
    assert.equal(api.digits(input, input + i * 2 + 1), input + i * 2, profile);
  for (const index of [0, 1, 2, 3, 4, 7, 8, 11, 12, 16, 19, 20, 23, 27, 28, 35]) {
    for (let c = 0; c <= 0xffff; ++c) {
      data.setUint16(input + index * 2, c, true);
      assert.equal(api.digits(input, input + 80), input + (c >= 48 && c <= 57 ? 80 : index * 2), profile);
    }
    data.setUint16(input + 2 * index, 48 + index % 10, true);
  }
  const end = data.byteLength;
  for (const span of [8, 24, 48, 56]) {
    const nearEnd = end - span;
    for (let ptr = nearEnd; ptr < end; ptr += 2) data.setUint16(ptr, 50, true);
    data.setUint16(end - 2, 44, true);
    assert.equal(api.digits(nearEnd, end + 30), end - 2, profile);
    data.setUint16(end - 2, 50, true);
    assert.throws(() => api.digits(nearEnd, end + 30), WebAssembly.RuntimeError, profile);
  }
  // Exercise all relative positions of a four-unit probe and following
  // vectors at a page seam, including odd addresses.
  const seam = end - 65536;
  for (let before = 1; before <= 40; before++) {
    const start = seam - before;
    for (let i = 0; i < 48; i++) data.setUint16(start + 2 * i, 48 + i % 10, true);
    for (let i = 0; i < 48; i++) {
      data.setUint16(start + 2 * i, 44, true);
      assert.equal(api.digits(start, start + 96), start + 2 * i, profile);
      data.setUint16(start + 2 * i, 48 + i % 10, true);
    }
  }
  for (const [text, valid] of [
    ["[12.123456789012345,-1.1e+1234567890123,0]", true],
    ["[12345678901234,1234.567890123456789e-23456789012345]", true],
    ["[12345678901234.]", false], ["[0123456789012345]", false],
    ["[0e+]", false], ["[1234567890ａ1234567]", false],
  ]) {
    const bytes = Buffer.from(text, "utf16le");
    new Uint8Array(data.buffer, input, bytes.length).set(bytes);
    assert.equal(api.scan(input, bytes.length), valid ? input + bytes.length : 0, profile);
  }
}
console.log("Digit scanners matched for all UTF-16 code units, odd spans, traps, and JSON number grammar.");
