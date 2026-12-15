import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(paths.length >= 2);
const window = 11 * 65536;
const apis = await Promise.all(paths.map(async path => {
  const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = exports.memory.grow(window / 65536) * 65536;
  return { exports, base, memory: new Uint8Array(exports.memory.buffer, base, window) };
}));

const float = new DataView(new ArrayBuffer(4));
function expectedBits(format, exponentBits, fractionBits, bias, code) {
  const sign = code >>> (exponentBits + fractionBits);
  const exponent = (code >>> fractionBits) & ((1 << exponentBits) - 1);
  const fraction = code & ((1 << fractionBits) - 1);
  if (format === 4 && exponent === 31)
    return ((sign << 31) | 0x7f800000 | (fraction ? 0x00400000 | (fraction << 21) : 0)) >>> 0;
  if (format === 3 && exponent === 15 && fraction === 7) return ((sign << 31) | 0x7fc00000) >>> 0;
  const value = exponent ? (1 + fraction * 2 ** -fractionBits) * 2 ** (exponent - bias) :
    fraction * 2 ** (1 - bias - fractionBits);
  float.setFloat32(0, sign ? -value : value);
  return float.getUint32(0);
}

for (const [format, e, f, bias] of [[0, 2, 1, 1], [1, 2, 3, 1], [2, 3, 2, 3], [3, 4, 3, 7], [4, 5, 2, 15]]) {
  const width = 1 + e + f;
  const radix = 1 << width;
  const count = 2 * radix * radix;
  const input = new Uint8Array(count * width / 8);
  const expected = new Uint32Array(count);
  for (let i = 0; i < count; ++i) {
    const code = i % 2 ? (i >>> (width + 1)) : (i >>> 1) & (radix - 1);
    const shift = i * width & 7;
    const offset = (i * width) >>> 3;
    input[offset] |= code << shift;
    if (shift + width > 8) input[offset + 1] |= code >>> (8 - shift);
    expected[i] = expectedBits(format, e, f, bias, code);
  }
  for (const [i, { exports, base, memory }] of apis.entries()) {
    const dst = base + 2 * 65536 + 8;
    memory.set(input, 1);
    exports.decodeFloats(dst, base + 1, count, format);
    assert.deepEqual(new Uint32Array(memory.buffer, dst, count), expected, `${paths[i]} ${format} all code pairs`);
  }

  const end = new Uint8Array(1024);
  for (let i = 0; i < end.length; ++i) end[i] = (i * 73 + 45) & 255;
  for (const count of [0, 1, 2, 3, 4, 5, 7, 8, 15, 16, 17, 31, 63, 64, 65, 72, 129]) {
    const packed = Math.ceil(count * width / 8);
    for (const [src, dst] of [[1, 91], [1, 400], [1, 1], [7, 1], [1, 7], [end.length - packed, 1],
      [end.length - packed + 1, 1], [1, end.length - count * 4], [1, end.length - count * 4 + 1]]) {
      const results = apis.map(({ exports, base, memory }) => {
        const scratch = memory.subarray(window - end.length);
        const nearEnd = base + window - end.length;
        scratch.set(end);
        let trap = false;
        try {
          exports.decodeFloats(nearEnd + dst, nearEnd + src, count, format);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trap = true;
        }
        return { trap, bytes: scratch.slice() };
      });
      for (const [i, result] of results.slice(1).entries())
        assert.deepEqual(result, results[0], `${paths[i + 1]} ${format} ${src}/${dst} ${count}`);
    }
  }
}
console.log("All FP4, FP6, and FP8 code pairs agree with the bit oracle, including overlap and trap prefixes.");
