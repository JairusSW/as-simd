import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const variants = await Promise.all(
  ["plain", "x64"].map(async (name) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(
      readFileSync("build/corpora/vector-equality/live-" + name + ".wasm"),
    );
    api.memory.grow(1);
    return api;
  }),
);
const seed = Uint8Array.from(
  { length: 65536 },
  (_, i) => (i * 173 + (i >> 7)) & 255,
);
for (const name of ["run", "fixed"])
  for (const n of [0, 1, 3, 4, 5, 7, 8, 9, 67])
    for (const kind of [-1, 0, 1, 2]) {
      for (const [dst, a, b] of [
        [9, 3, 2],
        [2, 9, 33],
        [3, 3, 3],
        [1, 65301, 65509],
        [65473, 9, 2],
        [100, 0xfffffffb, 8],
      ]) {
        const results = variants.map((api) => {
          const memory = new Uint8Array(api.memory.buffer);
          memory.set(seed);
          let result;
          try {
            result = api[name](dst, a, b, n, kind);
          } catch (error) {
            assert.ok(error instanceof WebAssembly.RuntimeError);
            result = "trap";
          }
          return [result, memory.slice()];
        });
        assert.deepEqual(...results);
      }
    }
console.log(
  "Fixed and dynamic selectors preserved return values and every byte after overlapping or trapping writes.",
);
