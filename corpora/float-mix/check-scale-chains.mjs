import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, ...profiles] = process.argv.slice(2);
const variants = await Promise.all(profiles.map(async name => {
  const bytes = readFileSync(`${dir}/${name}.wasm`);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  const base = api.memory.grow(8) * 65536;
  return { api, name, base, memory: new Uint8Array(api.memory.buffer, base, 524288) };
}));

const kernels = [
  ["audioCalibration", 32, [x => x * 8, x => x * 0.25, x => x * 2]],
  ["temporaryAttenuation", 32, [x => x / 2 ** 32, x => x * 2 ** 32]],
  ["invertedEnvelope", 64, [x => x / 8, x => x * -16, x => x * 4, Math.abs, x => -x]],
  ["scientificGain", 64, [x => x * 2 ** 100, x => x / 2 ** 50, x => x * 32, x => x * 0.5]],
];

for (const [name, bits, operations] of kernels) {
  const size = bits / 8;
  const expBits = bits === 32 ? 8 : 11;
  const fractionBits = BigInt(bits - expBits - 1);
  const set = bits === 32 ? "setUint32" : "setBigUint64";
  const get = bits === 32 ? "getUint32" : "getBigUint64";
  const view = (available, offset, bytes) => new DataView(available.buffer, available.byteOffset + offset, bytes);
  const patterns = [false, true].map(normal => {
    const raw = [];
    for (const sign of [0n, 1n]) for (let exp = 0; exp < 2 ** expBits; exp++) {
      if (normal && (((exp >> (expBits - 1)) ^ (exp >> (expBits - 2))) & 1) === 0) continue;
      for (const fraction of [0n, 1n, 1n << (fractionBits - 1n), (1n << fractionBits) - 1n])
        raw.push((sign << BigInt(bits - 1)) | (BigInt(exp) << fractionBits) | fraction);
    }
    const input = new Uint8Array(raw.length * size);
    const data = view(input, 0, input.length);
    raw.forEach((value, i) => data[set](size * i, bits === 32 ? Number(value) : value, true));
    return input;
  });
  for (const length of [16, 1024]) {
    const segmented = patterns[1].slice(0, 4096);
    segmented.set(patterns[0].subarray(0, length), 128);
    patterns.push(segmented);
  }
  for (const input of patterns) {
    const expected = new DataView(new ArrayBuffer(input.length));
    const read = `getFloat${bits}`, write = `setFloat${bits}`;
    const samples = view(input, 0, input.length);
    const round = bits === 32 ? Math.fround : x => x;
    for (let i = 0; i < input.length; i += size)
      expected[write](i, operations.reduce((x, step) => round(step(x)), samples[read](i, true)), true);
    for (const v of variants) for (const [src, dst] of [[3, 197121], [3, 3], [29, 3]]) {
      v.memory.fill(0xa5);
      v.memory.set(input, src);
      v.api[name](v.base + dst, v.base + src, 0, input.length / 16);
      const actual = view(v.memory, dst, input.length);
      for (let i = 0; i < input.length; i += size) {
        if (Number.isNaN(expected[read](i, true))) {
          assert.ok(Number.isNaN(actual[read](i, true)), `${name}/${v.name} NaN lane ${i}`);
          assert.ok(BigInt(actual[get](i, true)) & (1n << (fractionBits - 1n)), `${name}/${v.name} quiet NaN lane ${i}`);
        } else assert.equal(actual[get](i, true), expected[get](i, true), `${name}/${v.name} lane ${i}`);
      }
      if (dst > src) assert.equal(v.memory[dst + input.length], 0xa5);
    }
  }
  const end = variants[0].memory.length;
  for (const [src, dst, blocks] of [[3, 5, 69], [7, 0, 67], [1, 10000, 63], [end - 1039, 17, 65],
    [1, end - 1027, 65], [1, end - 15, 64], [end - 71, 1075, 0xffffffff]]) {
    const snapshots = variants.map(v => {
      v.memory.fill(0xa5);
      const data = view(v.memory, 0, end);
      for (let i = 0; i + size <= Math.min(blocks * 16, end - src); i += size)
        data[`setFloat${bits}`](src + i, (i % 97 + 1) / 32, true);
      let trapped = false;
      try { v.api[name](v.base + dst, v.base + src, 0, blocks); }
      catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, v.memory.slice()];
    });
    for (const snapshot of snapshots.slice(1)) assert.deepEqual(snapshot, snapshots[0], `${name}/${src}/${dst}`);
  }
}
console.log("FP32 and FP64 scale chains match the stepwise oracle, quiet NaNs, overlaps, and trap prefixes.");
