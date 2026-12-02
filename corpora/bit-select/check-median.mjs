import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const mode of ["plain", "auto"]) {
  const file = "build/corpora/bit-select/median-" + mode + ".wasm";
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
  const base = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base, 1024);
  for (const blocks of [0, 1, 2, 5, 23]) for (const dst of [0, 3, 9, 512]) {
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 73) ^ (i >>> 2);
    const expected = bytes.slice();
    for (let i = 0; i < blocks * 16; i += 16) {
      const window = expected.slice(3 + i, 3 + i + 18);
      for (let j = 0; j < 16; j++) {
        const a = window[j], b = window[j + 1], c = window[j + 2];
        expected[dst + i + j] = a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
      }
    }
    api.medianRow(base + dst, base + 3, blocks);
    assert.deepEqual(bytes, expected);
  }
  const end = api.memory.buffer.byteLength;
  new Uint8Array(api.memory.buffer, end - 32).fill(173);
  bytes.fill(91, 0, 32);
  assert.throws(() => api.medianRow(base, end - 32, 2), WebAssembly.RuntimeError);
  assert.ok(bytes.slice(0, 16).every(x => x === 173));
  assert.ok(bytes.slice(16, 32).every(x => x === 91));
}
console.log("Median rows matched the scalar oracle on sliding windows, overlap and partial progress on traps.");
