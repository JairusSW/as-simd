import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const variants = await Promise.all(
  [0, 1].map(async (batch) => {
    const file = "build/corpora/packed-length/live-" + batch + ".wasm";
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(file));
    api.memory.grow(1);
    return api;
  }),
);
for (const [p, start, length] of [
  [31, 0, 0],
  [41, 17, 2080],
  [50, -32, 8191],
  [10, 7, 2047],
  [10, 7, 2055],
  [1, 0, 65000],
  [60000, 0, 20000],
  [0, 0x7ffffff8, 17],
]) {
  const results = variants.map((api) => {
    const data = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < data.length; i++) data[i] = i % 7 ? i : 0;
    const out = 13;
    let trapped = false;
    try {
      api.partition(p, start, length, out);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      trapped = true;
    }
    return [trapped, data.slice(out, out + 28), api.dependent(17, 8192)];
  });
  assert.deepEqual(results[0], results[1]);
}
console.log(
  "Batched mask counts preserved dependent predicates, live locals and trapping loads.",
);
