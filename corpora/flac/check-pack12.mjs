import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async path =>
  (await WebAssembly.instantiate(readFileSync(path))).instance.exports));
for (const variant of variants) variant.memory.grow(1);
const size = variants[0].memory.buffer.byteLength;
const initial = Uint8Array.from({ length: size }, (_, i) => (139 * i + (i >> 8)) & 255);
for (const n of [0, 7, 8, 15, 16, 17, 23, 24, 25, 63, 64, 65, 511]) {
  for (const [src, dst] of [
    [5, 4097], [5, 6], [7, 1], [size - 31, 5], [size - 32, 5],
    [5, size - 23], [5, size - 24], [0xfffffff1, 5],
  ]) {
    for (const [held, wasted] of [
      [0, 8], [7, 7], [6, 6], [5, 5], [4, 4], [3, 3], [2, 2], [1, 1],
      [0, 4], [4, 3], [4, 5],
    ]) {
      const results = variants.map(({ memory, packLive }) => {
        const bytes = new Uint8Array(memory.buffer);
        bytes.set(initial);
        let acc;
        try {
          acc = packLive(src, n, dst, 0x89abcdef, held, wasted);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
        }
        return [acc, bytes];
      });
      assert.deepEqual(results[1], results[0], [n, src, dst, held, wasted].join("/"));
    }
  }
}
console.log("Verified live accumulator bits, unaligned spans, overlap, and partial writes before traps.");
