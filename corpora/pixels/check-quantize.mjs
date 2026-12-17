import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [root, ...args] = process.argv.slice(2);
const ties = args[0] === "--ties";
if (ties) args.shift();
const words = args[0] === "--words";
const signed = args[0] === "--signed" || words;
if (signed) args.shift();
const pseudo = args[0] === "--pseudo";
if (pseudo) args.shift();
const paths = args;
const edge = [
  0x80000000, 0, 0x80000001, 1, 0x7f800000, 0xff800000, 0x7f800001, 0xffc81234,
  0x42feffff, 0x437e8000, 0x437effff, 0x437f0000, 0x437f0001,
  0x46ffff00, 0x47000000, 0x477ffeff, 0x477fff00, 0x477fff01, 0x47800000,
  0x4effffff, 0x4f000000, 0x4f7fffff, 0x4f800000,
];
if (signed) edge.push(
  0xbf800001, 0xbf800000, 0xbf7fffff, 0x3b800000, 0xbb800000,
  0x37800000, 0xb7800000, 0x3f7ffe00, 0x3f7fff00, 0xbf7fff00,
);
if (ties) {
  const bits = new DataView(new ArrayBuffer(4));
  for (let i = 0; i < 256; i++) {
    const samples = [(i + 0.375) / 255];
    if (signed) {
      samples.push((i - 127.5) / 128, (i - 127.5) / 32768);
      samples.push((i - 32896.5) / 32768, (i + 32639.5) / 32768);
    } else samples.unshift(i + 0.5);
    for (const sample of samples) {
      bits.setFloat32(0, sample, true);
      const tie = bits.getUint32(0, true);
      edge.push(tie - 1, tie, tie + 1);
    }
  }
}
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
const fixtures = signed ? [["normalized", 1], ["audio", 1.75]] : [["normalized", 1], ["depth", 65535]];
for (const [fixture, scale] of fixtures) {
  const bytes = Buffer.alloc(1048576);
  for (let i = 0; i < bytes.length; i += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const bias = fixture === "audio" ? 0.667 : 0.167;
    bytes.writeFloatLE((((state >>> 0) % 16384) / 12288 - bias) * scale, i);
  }
  writeFileSync(`${root}/${fixture}.bin`, bytes);
}

const kernels = words ? [["audioPCM16", 2], ["lumaBytes", 1], ["depthU16", 2]]
  : signed ? [["signedImageBytes", 1], ["audioPCM8", 1], ["audioPCM16", 2]]
  : [["imageBytes", 1], ["normalizedBytes", 1], ["depthU16", 2]];
const nearestEven = value => {
  const lower = Math.floor(value);
  return lower + Number(value - lower > 0.5 || value - lower === 0.5 && (lower & 1) !== 0);
};
for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const page = words ? api.__pin(api.__new(65536, 1)) : api.memory.grow(1) * 65536;
  for (const [kernel, width] of kernels) {
    const signedOutput = signed && (!words || kernel === "audioPCM16");
    const lower = signedOutput ? width === 1 ? -128 : -32768 : 0;
    const upper = signedOutput ? -lower - 1 : width === 1 ? 255 : 65535;
    const round = width === 1 || signedOutput ? nearestEven : Math.trunc;
    const read = signedOutput ? width === 1 ? "getInt8" : "getInt16" : width === 1 ? "getUint8" : "getUint16";
    for (const [src, dst] of [[3, 25005], [3, 3], [13, 3]]) {
      const bytes = new Uint8Array(api.memory.buffer, page, 65536);
      bytes.fill(0xa5);
      bytes.set(special, src);
      api[kernel](page + dst, page + src, 0, sweep.length / 4);
      const data = new DataView(api.memory.buffer, page, 65536);
      for (let i = 0; i < sweep.length; ++i) {
        const value = special.readFloatLE(4 * i);
        let input = value;
        if (kernel === "normalizedBytes") input = Math.fround(Math.fround(value * 255) + 0.125);
        if (kernel === "signedImageBytes") input = Math.fround(Math.fround(value * 255) - 128);
        if (kernel === "audioPCM8") input = Math.fround(value * 128);
        if (kernel === "audioPCM16") input = Math.fround(value * 32768);
        if (kernel === "lumaBytes") input = Math.fround(value * 255);
        const nan = pseudo && signedOutput ? width === 1 ? lower : upper : 0;
        const bounded = Number.isNaN(input) ? nan : Math.min(Math.max(input, lower), upper);
        const expected = round(bounded);
        const actual = data[read](dst + width * i, true);
        assert.equal(actual, expected, `${path} ${kernel} input 0x${sweep[i].toString(16)}`);
      }
      if (dst > src) assert.equal(data.getUint8(dst + sweep.length * width), 0xa5);
    }
  }
}
if (paths.length)
  console.log("Quantization matched rounded bytes and depth words for raw binary32, including NaNs, ties, and overflow.");
