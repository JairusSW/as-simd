import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [root, ...paths] = process.argv.slice(2);
const edge = [
  0x80000000, 0, 0x80000001, 1, 0x7f800000, 0xff800000, 0x7f800001, 0xffc81234,
  0x42feffff, 0x437e8000, 0x437effff, 0x437f0000, 0x437f0001,
  0x46ffff00, 0x47000000, 0x477ffeff, 0x477fff00, 0x477fff01, 0x47800000,
  0x4effffff, 0x4f000000, 0x4f7fffff, 0x4f800000,
];
let state = 0x4e6a7629;
const sweep = new Uint32Array(4096);
sweep.set(edge);
for (let i = edge.length; i < sweep.length; ++i) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  sweep[i] = state;
}
const special = Buffer.alloc(sweep.byteLength);
sweep.forEach((bits, i) => special.writeUInt32LE(bits, 4 * i));
writeFileSync(`${root}/special.bin`, special);
for (const [fixture, scale] of [["normalized", 1], ["depth", 65535]]) {
  const bytes = Buffer.alloc(1048576);
  for (let i = 0; i < bytes.length; i += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes.writeFloatLE((((state >>> 0) % 16384) / 12288 - 0.167) * scale, i);
  }
  writeFileSync(`${root}/${fixture}.bin`, bytes);
}

const kernels = [["imageBytes", 1], ["normalizedBytes", 1], ["depthU16", 2]];
const nearestEven = value => {
  const lower = Math.floor(value);
  return lower + Number(value - lower > 0.5 || value - lower === 0.5 && (lower & 1) !== 0);
};
for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const page = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, page, 65536);
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (const [kernel, width] of kernels) {
    const limit = width === 1 ? 255 : 65535;
    for (const [src, dst] of [[3, 25005], [3, 3], [13, 3]]) {
      bytes.fill(0xa5);
      bytes.set(special, src);
      api[kernel](page + dst, page + src, 0, sweep.length / 4);
      for (let i = 0; i < sweep.length; ++i) {
        const value = special.readFloatLE(4 * i);
        const input = kernel === "normalizedBytes" ? Math.fround(Math.fround(value * 255) + 0.125) : value;
        const bounded = Number.isNaN(input) ? 0 : Math.min(Math.max(input, 0), limit);
        const expected = width === 1 ? nearestEven(bounded) : Math.trunc(bounded);
        const actual = width === 1 ? data.getUint8(dst + i) : data.getUint16(dst + 2 * i, true);
        assert.equal(actual, expected, `${path} ${kernel} input 0x${sweep[i].toString(16)}`);
      }
      if (dst > src) assert.equal(bytes[dst + sweep.length * width], 0xa5);
    }
  }
}
console.log("Quantization matched rounded bytes and depth words for raw binary32, including NaNs, ties, and overflow.");
