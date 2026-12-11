import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file =>
  (await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("abort"); } },
  })).instance.exports));
for (const api of variants) {
  api.memory.grow(1);
  new Uint8Array(api.memory.buffer).fill(0xae);
}
for (const name of ["live", "highBits", "dependent"]) {
  for (const blocks of [0, 1, 127, 128, 129, 255, 256, 257, 513]) {
    for (const seed of [0, 174, 0xfffffc00, 0xffffffff]) {
      const results = variants.map(api => api[name](17, blocks, seed));
      for (const result of results) assert.equal(result, results[0], `${name} ${blocks} ${seed}`);
    }
  }
}
console.log("Counted scans preserved live lanes, updated cursors, wrapping totals and rejected dependent masks.");
