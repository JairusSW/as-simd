import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = process.argv[2];
const apis = await Promise.all(["simd", "mixed"].map(async name => {
  const { instance } = await WebAssembly.instantiate(readFileSync(`${root}/${name}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  instance.exports.memory.grow(1);
  return instance.exports;
}));
const patterns = [
  0, 0x80000000, 1, 0x807fffff, 0x00800000, 0x9f800000,
  0x20000000, 0xbfc00001, 0x5f800000, 0xe0000000, 0x7f7fffff,
  0xff800000, 0x7f800000, 0x7f800123, 0xffc50000,
];
const nan = bits => (bits & 0x7fffffff) > 0x7f800000;
for (const name of ["audioGain", "rectifiedGain"]) {
  for (const [dstOffset, srcOffset] of [[24, 192], [24, 24], [24, 28], [28, 24], [104, 24], [24, 104]]) {
    for (const blocks of [0, 1, 2, 3, 7]) {
      const [expected, actual] = apis.map(api => {
        const bytes = new Uint8Array(api.memory.buffer, api.memory.buffer.byteLength - 256, 256);
        const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        for (let i = 0; i < 64; ++i) data.setUint32(4 * i, patterns[i % patterns.length], true);
        const run = () => api[name](bytes.byteOffset + dstOffset, bytes.byteOffset + srcOffset, 0, blocks);
        if (Math.max(dstOffset, srcOffset) + 16 * blocks > bytes.length)
          assert.throws(run, WebAssembly.RuntimeError);
        else run();
        return Uint32Array.from({ length: 64 }, (_, i) => data.getUint32(4 * i, true));
      });
      for (const [i, bits] of expected.entries()) {
        if (nan(bits) && nan(actual[i])) {
          assert.equal(actual[i] & 0x00400000, bits & 0x00400000);
          if (name === "rectifiedGain" && 4 * i >= dstOffset && 4 * i < dstOffset + 16 * blocks &&
              Math.max(dstOffset, srcOffset) + 16 * blocks <= 256) assert.equal(actual[i] >>> 31, 0);
        } else assert.equal(actual[i], bits, `${name}, offsets ${dstOffset}/${srcOffset}, blocks ${blocks}, word ${i}`);
      }
    }
  }
}
console.log("native and mixed scaling agree for exceptional lanes, overlap, tails, and partial traps");
