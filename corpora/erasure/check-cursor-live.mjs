import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance } = await WebAssembly.instantiate(readFileSync(file));
  instance.exports.memory.grow(1);
  return instance.exports;
}));
assert.ok(variants.length >= 2);
const end = variants[0].memory.buffer.byteLength;
for (const blocks of [0, 1, 7, 8, 9, 11, 32, 33]) {
  for (const args of [
    [31, 1024, 2049, 4097],
    [31, 1024, 2049, 2049],
    [31, 1024, 1031, 4097],
    [31, 39, 2049, 4097],
    [end - 16 * blocks, 1024, 2049, 4097],
    [end - 16 * blocks + 1, 1024, 2049, 4097],
    [31, 1024, 2049, end - 16 * blocks + 1],
  ]) {
    const results = variants.map(api => {
      const data = new Uint8Array(api.memory.buffer);
      for (let index = 0; index < data.length; ++index)
        data[index] = (index * 29 + (index >>> 4)) & 255;
      let value;
      try {
        value = api.live(...args, blocks);
      } catch (err) {
        assert.ok(err instanceof WebAssembly.RuntimeError);
      }
      return { value, data: data.slice() };
    });
    for (const result of results.slice(1)) assert.deepEqual(result, results[0], `${args}/${blocks}`);
  }
}
console.log("Fused cursor maps preserve live vectors, cursors, counters, overlap, and the writes before traps.");
