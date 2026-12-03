import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const mode of ["plain", "off", "auto", "hand", "direct", "fallback"]) {
  const file = "build/corpora/horizontal-sum/bits-" + mode + ".wasm";
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), { env: { abort() { throw Error("abort"); } } });
  const base = api.__new ? api.__pin(api.__new(16384, 1)) : api.memory.grow(1) * 65536;

  const p = base + 3, q = base + 4099;
  for (let bit = 0; bit < 32; bit++) {
    const setup = new DataView(api.memory.buffer);
    for (let i = 0; i < 256; i++) {
      const value = (1 << bit) | ((i * 153149) & 0xa5a5a5a5);
      setup.setInt32(p + 4 * i, value, true);
      setup.setInt32(q + 4 * i, i === bit ? value ^ (1 << bit) : value, true);
    }
    for (const n of [0, 1, 3, 4, 5, 17, 64]) {
      const mem = new DataView(api.memory.buffer);
      let union = 0, common = 0x7fffffff, parity = 0x123456789abcdefn;
      for (let i = 0; i < n * 16; i += 4) {
        const value = mem.getInt32(p + i, true);
        union |= value ^ mem.getInt32(q + i, true);
        common &= value;
      }
      for (let i = 0; i < n * 16; i += 8) parity ^= mem.getBigInt64(p + i, true);
      assert.equal(api.changedFlags(0, p, q, n), union);
      assert.equal(api.commonFlags(p, n), common);
      assert.equal(api.checksum64(p, n), parity);
    }
  }
  assert.throws(() => api.changedFlags(0, p, api.memory.buffer.byteLength - 15, 1), WebAssembly.RuntimeError);
  assert.throws(() => api.commonFlags(api.memory.buffer.byteLength - 15, 1), WebAssembly.RuntimeError);
  assert.throws(() => api.checksum64(api.memory.buffer.byteLength - 15, 1), WebAssembly.RuntimeError);
}
console.log("Changed bits, intersections and parity matched scalar oracles across all bit positions and tails.");
