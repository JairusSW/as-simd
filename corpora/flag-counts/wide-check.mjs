import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [dir, fixture, ...profiles] = process.argv.slice(2);
const input = Buffer.alloc(65536);
let state = 37;
for (let i = 0; i < input.length / 4; ++i) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  const amplitude = (i % 257 - 128) / 128 * 1.1;
  input.writeFloatLE(amplitude + (state / 0xffffffff - 0.5) * 0.1, i * 4);
}
writeFileSync(fixture, input);
for (const profile of profiles.length ? profiles : ["plain", "control", "hand", "shuffle", "narrow", "swar"]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  new Uint8Array(api.memory.buffer, base, input.length).set(input);
  const data = new DataView(api.memory.buffer);
  const special = [-Infinity, Infinity, NaN, -0, 0, Math.fround(0.95), 0.95001, -0.95001];
  special.forEach((value, i) => data.setFloat32(base + 4 * i, value, true));
  for (const start of [base, base + 1, base + 15, base + 16, base + 127]) {
    for (const blocks of [0, 1, 3, 4, 5, 31, 64, 512, 1024]) {
      let negative = 0, clipped = 0;
      for (let offset = start; offset < start + blocks * 16; offset += 4) {
        negative += Number(data.getInt32(offset, true) < 0);
        clipped += Number(data.getFloat32(offset, true) > Math.fround(0.95));
      }
      assert.equal(api.negativePcm32(start, blocks), negative, profile);
      assert.equal(api.clippedFloat32(start, blocks), clipped, profile);
    }
  }
  assert.throws(() => api.negativePcm32(data.byteLength - 63, 4), WebAssembly.RuntimeError, profile);
  assert.throws(() => api.clippedFloat32(data.byteLength - 64, 5), WebAssembly.RuntimeError, profile);
  assert.throws(() => api.negativePcm32(data.byteLength - 64, 0x10000000), WebAssembly.RuntimeError, profile);
}
console.log("Packed word signs and clipping counts matched independent scalar oracles and traps.");
