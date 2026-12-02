import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const stem of ["auto", "auto-packed"]) {
  const variants = [];
  for (const mode of ["plain", "0", "1", "jsc"]) {
    const path = "build/corpora/alu-mix/" + stem + "-" + mode + ".wasm";
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(path));
    api.memory.grow(1);
    variants.push(api);
  }
  const end = variants[0].memory.buffer.byteLength;
  for (const fn of Object.keys(variants[0]).filter((k) => k !== "memory")) {
    for (const n of [0, 1, 3, 4, 5, 8, 9]) {
      for (const [dst, src] of [
        [2, 1],
        [1, 9],
        [7, 7],
        [end - 9, 1],
        [1, end - 9],
        [end - 58, 7],
        [7, end - 58],
        [0xfffffff9, 1],
        [1, 0xfffffff9],
      ]) {
        const results = variants.map((api) => {
          const bytes = new Uint8Array(api.memory.buffer);
          for (let i = 0; i < 192; i++)
            bytes[i] = bytes[end - 192 + i] = i * 43 + 7;
          let trapped = false;
          try {
            api[fn](dst, src, 0, n);
          } catch (e) {
            if (!(e instanceof WebAssembly.RuntimeError)) throw e;
            trapped = true;
          }
          return [trapped, bytes.slice(0, 192), bytes.slice(-192)];
        });
        for (const result of results.slice(1))
          assert.deepEqual(result, results[0], fn);
      }
    }
  }
}
console.log(
  "Mixed schedules preserved tails, overlap, traps and all partial writes.",
);
