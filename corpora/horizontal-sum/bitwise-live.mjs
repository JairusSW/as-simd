import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const variants = [];
for (const mode of ["plain", "auto"]) {
  const file = "build/corpora/horizontal-sum/bits-live-" + mode + ".wasm";
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
  api.memory.grow(1);
  variants.push(api);
}
for (const [p, n, out] of [[3, 0, 32], [1, 16, 23], [7, 15, 19], [65500, 6, 8]]) {
  for (const seed of [0, -1, 0x3210987]) {
    const results = variants.map(api => {
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i * 73 + (i >>> 4);
      const invoke = fn => {
        try { return fn(); }
        catch (error) { assert.ok(error instanceof WebAssembly.RuntimeError); return "trap"; }
      };
      return [invoke(() => api.mixed(p, n, seed)), invoke(() => api.feedback(p, n, out, seed)), bytes.slice()];
    });
    assert.deepEqual(results[1], results[0]);
  }
}
console.log("Bitwise feedback, partial stores on traps and mixed operators matched plain SIMD.");
