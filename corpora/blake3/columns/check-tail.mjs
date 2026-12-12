import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance } = await WebAssembly.instantiate(readFileSync(path));
  if (instance.exports.memory.buffer.byteLength === 0) instance.exports.memory.grow(1);
  return instance.exports;
}));

const bytes = Uint8Array.from({ length: 4096 }, (_, i) => (i * 7 + (i >>> 4)) % 251);
for (const counter of [0n, 0xffffffffn, 0xffffffffffffffffn]) {
  for (const flags of [0, 3, 16, 64]) {
    for (const [src, key, dst] of [
      [1, 2083, 2163], [1, 2083, 1031], [1, 2083, 2091],
      [2100, 2083, 2163], [1, 4073, 2163], [1, 2083, 4060],
    ]) {
      const [expected, ...results] = modules.map(e => {
        const base = e.memory.buffer.byteLength - bytes.length;
        const view = new Uint8Array(e.memory.buffer, base);
        view.set(bytes);
        let trapped = false;
        try {
          e.compress2Chunks(base + src, base + key, counter, flags, base + dst);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, view.slice()];
      });
      for (const result of results) assert.deepEqual(result, expected);
    }
  }
}
console.log("Two-chunk exports agreed on counters, flags, overlap and partial writes.");
