import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
const kernels = ["audioEnvelope", "negativeMagnitude64", "rectifiedGain", "invertAndAttenuate"];
const input = new Uint32Array(256 * 2 * 4 + 4);
let index = 0;
for (const sign of [0, 0x80000000]) {
  for (let exponent = 0; exponent < 256; ++exponent)
    for (const mantissa of [0, 1, 0x400000, 0x7fffff])
      input[index++] = sign | (exponent << 23) | mantissa;
}
// Signaling and quiet binary64 NaNs, including patterns with arbitrary low words.
input.set([0x76543210, 0x7ff00000, 0x12345678, 0xfff80000], index);
const center = input.filter(bits => ((bits ^ (bits << 1)) & 0x40000000) !== 0);
const float = new DataView(new ArrayBuffer(4));
for (const path of paths) {
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  const base = api.memory.grow(1) * 65536;
  const data = new DataView(api.memory.buffer, base, 65536);
  for (const kernel of kernels) for (const values of [input, center]) {
    for (const [src, dst] of [[5, 28001], [5, 5], [9, 5]]) {
      values.forEach((bits, i) => data.setUint32(src + 4 * i, bits, true));
      api[kernel](base + dst, base + src, 0, values.length / 4);
      for (const [i, bits] of values.entries()) {
        const got = data.getUint32(dst + 4 * i, true);
        if (kernel === "audioEnvelope") {
          assert.equal(got, bits & 0x7fffffff, `${path} ${kernel} lane ${i}`);
        } else if (kernel === "negativeMagnitude64") {
          assert.equal(got, i & 1 ? (bits | 0x80000000) >>> 0 : bits, `${path} ${kernel} word ${i}`);
        } else {
          float.setUint32(0, bits, true);
          const value = float.getFloat32(0, true);
          const expected = kernel === "rectifiedGain" ? Math.abs(value * 2) : value / -4;
          if (Number.isNaN(expected)) {
            assert.equal(got & 0x7fc00000, 0x7fc00000, `${path} ${kernel} quiet NaN ${i}`);
            if (kernel === "rectifiedGain") assert.equal(got >>> 31, 0, `${path} ${kernel} NaN sign ${i}`);
          } else {
            float.setFloat32(0, expected, true);
            assert.equal(got, float.getUint32(0, true), `${path} ${kernel} lane ${i}`);
          }
        }
      }
    }
  }
}
console.log("Float sign fusion matched exact lane bits, arithmetic NaNs, and forward-safe overlaps.");
