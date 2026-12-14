import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(2);
  return { api, path };
}));
assert.ok(modules.length > 1);
const extent = 131072;
const seed = Buffer.alloc(extent);
const edges = [0, 0x80000000, 0x7f800000, 0xff800000, 0x7fc00000, 0xff800001, 0x37800000, 0xb7800000];
let rng = 0xf3adc9d1;
for (let i = 0; i < extent / 4; ++i) {
  rng ^= rng << 13;
  rng ^= rng >>> 17;
  rng ^= rng << 5;
  seed.writeUInt32LE(i % 13 < edges.length ? edges[i % 13] : rng >>> 0, i * 4);
}
const nearest = value => {
  const base = Math.floor(value);
  return base + Number(value - base > 0.5 || (value - base === 0.5 && base % 2 !== 0));
};
for (const [fn, inputsPerGroup, laneBytes, lo, hi, scale] of [
  ["pcmFingerprint", 2, 2, -32768, 32767, 32768],
  ["pixelFingerprint", 4, 1, 0, 255, 255],
]) {
  const run = (api, dst, hashes, src, count) => {
    const base = api.memory.buffer.byteLength - extent;
    const bytes = new Uint8Array(api.memory.buffer, base, extent);
    bytes.set(seed);
    try {
      api[fn](base + dst, base + hashes, base + src, 0, count);
      return [false, bytes.slice()];
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      return [true, bytes.slice()];
    }
  };
  for (const count of [0, 1, 4, 15, 16, 31, 32, 33, 193, 257, 1031]) {
    const groups = Math.floor(count / inputsPerGroup);
    for (const [dst, hashes, src] of [
      [25001, 48003, 3], [4, 48003, 3], [3, 48003, 3], [25001, 25005, 3], [25001, 8, 3],
      [25001, 48003, extent - groups * inputsPerGroup * 16 + 1],
      [25001, extent - groups * 16 + 1, 3], [extent - groups * 16 + 1, 48003, 3],
    ]) {
      const [reference, ...candidates] = modules.map(({ api }) => run(api, dst, hashes, src, count));
      for (const [i, result] of candidates.entries())
        assert.deepEqual(result, reference, `${modules[i + 1].path} ${fn} ${dst}/${hashes}/${src} count ${count}`);
      if (dst !== 25001 || hashes !== 48003 || src !== 3) continue;
      assert.equal(reference[0], false);
      const actual = new DataView(reference[1].buffer);
      for (let lane = 0; lane < groups * 16 / laneBytes; ++lane) {
        const input = Math.fround(seed.readFloatLE(src + lane * 4) * scale);
        const expected = Number.isNaN(input) ? 0 : nearest(Math.max(lo, Math.min(hi, input)));
        const value = laneBytes === 1 ? actual.getUint8(dst + lane) : actual.getInt16(dst + 2 * lane, true);
        assert.equal(value, expected);
      }
      for (let offset = 0; offset < groups * 16; offset += 8) {
        const word = actual.getBigUint64(dst + offset, true);
        const first = BigInt.asUintN(64, (word ^ (word >> 33n)) * 0xff51afd7ed558ccdn);
        const second = BigInt.asUintN(64, (first ^ (first >> 33n)) * 0xc4ceb9fe1a85ec53n);
        assert.equal(actual.getBigUint64(hashes + offset, true), second ^ (second >> 33n));
      }
    }
  }
}
console.log("Packed fingerprints preserve quantized output, digest, overlap, tails, and partial traps.");
