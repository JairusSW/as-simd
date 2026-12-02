import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const variant of ["plain", "hand", "simd", "auto", "simd-auto"]) {
  const module = new WebAssembly.Module(
    readFileSync("build/corpora/flag-counts/" + variant + ".wasm"),
  );
  const { memory, utf8Continuations, negativeSamples } =
    new WebAssembly.Instance(module).exports;
  memory.grow(1);
  const bytes = new Uint8Array(memory.buffer);
  let state = 42;
  for (let i = 0; i < bytes.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    bytes[i] = i < 256 ? i : state >>> 24;
  }
  for (const start of [0, 1, 15, 31, bytes.length - 256]) {
    for (const blocks of [0, 1, 7, 16]) {
      const input = bytes.subarray(start, start + 16 * blocks);
      assert.equal(
        utf8Continuations(start, blocks),
        input.filter((x) => (x & 192) === 128).length,
      );
      assert.equal(
        negativeSamples(start, blocks),
        input.filter((x, i) => i & 1 && x >= 128).length,
      );
    }
  }
}
