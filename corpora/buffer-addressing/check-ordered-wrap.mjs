import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

async function run(path) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("abort"); } },
  });
  const capacity = 0x100000000;
  api.memory.grow((capacity - api.memory.buffer.byteLength) / 65536);
  const memory = new Uint8Array(api.memory.buffer);
  const windows = [[0, 4096], [8192, 24576], [capacity - 64, capacity]];
  return [0, 1, 2].map(index => {
    for (const [start, stop] of windows) {
      for (let i = start; i < stop; ++i) memory[i] = (i ^ (i >>> 3) ^ (i >>> 8)) & 255;
    }
    const args = [8192, 16384, 20480];
    args[index] = capacity - 32;
    try {
      api.bitmapDifference(...args, 257);
    } catch (cause) {
      throw new Error(`${path}, wrapped pointer argument ${index}`, { cause });
    }
    return windows.map(([start, stop]) => memory.slice(start, stop));
  });
}

const [stock, ...optimized] = process.argv.slice(2);
assert.ok(optimized.length, "provide stock SIMD and one or more optimized modules");
const expected = await run(stock);
for (const path of optimized) assert.deepEqual(await run(path), expected, path);
console.log("Full 4 GiB memory preserves pointer wrap in the destination and both inputs.");
