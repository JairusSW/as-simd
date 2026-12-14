import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kernels = [["commonPrefix", 1], ["commonUtf16", 2], ["unchangedRecords", 16]];
const wasmDir = process.argv[2] ?? "build/compare-scan";
const profiles = process.env.AS_SIMD_COMPARE_PROFILES?.split(" ") ?? ["plain", "control", "hand", "simd", "mixed"];
for (const profile of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasmDir + "/" + profile + ".wasm"), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const memory = new Uint8Array(api.memory.buffer);
  const left = base + 1, right = base + 1035;
  for (const [kernel, lane] of kernels) {
    const invoke = (a, b, bytes) => api[kernel](0, a, b, bytes);
    for (const bytes of [0, 16, 32, 64, 80, 96, 112, 128, 144, 192, 208, 512]) {
      memory.fill(0xaf, left, left + bytes);
      memory.fill(0xaf, right, right + bytes);
      assert.equal(invoke(left, right, bytes), bytes);
      assert.equal(invoke(left, left, bytes), bytes);
      for (let i = 0; i < bytes; ++i) {
        memory[right + i] ^= 1;
        assert.equal(invoke(left, right, bytes), i - i % lane, [profile, kernel, bytes, i].join("/"));
        memory[right + i] ^= 1;
      }
    }
    const overlap = left + 5;
    memory.fill(0x92, left, left + 533);
    memory[left + 313] ^= 1;
    assert.equal(invoke(left, overlap, 512), 308 - 308 % lane);
    assert.equal(invoke(overlap, left, 512), 308 - 308 % lane);

    // Both orderings can return at an earlier mismatch without attempting
    // the out-of-bounds load from the trailing group.
    const limit = memory.length;
    for (const available of [8, 16, 32, 48, 64, 80, 112]) {
      const nearEnd = limit - available;
      memory.fill(0xaf, nearEnd);
      memory.fill(0xaf, left, left + 256);
      for (const [a, b] of [[nearEnd, left], [left, nearEnd]]) {
        assert.throws(() => invoke(a, b, 256), WebAssembly.RuntimeError);
        memory[left] ^= 0x80;
        if (available < 16) assert.throws(() => invoke(a, b, 256), WebAssembly.RuntimeError);
        else assert.equal(invoke(a, b, 256), 0);
        memory[left] ^= 0x80;
        if (available >= 32) {
          memory[left + available - 1] ^= 1;
          assert.equal(invoke(a, b, 256), available - lane);
          memory[left + available - 1] ^= 1;
        }
      }
    }
    assert.throws(() => invoke(left, 0xfffffff0, 256), WebAssembly.RuntimeError);
  }
  console.log(profile + " matched each mismatch lane, unaligned inputs, overlap, and trap order.");
}
