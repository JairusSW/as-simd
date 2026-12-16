import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [stock, ...candidates] = process.argv.slice(2);
assert.ok(stock && candidates.length);
const memorySize = 65536 * 2;
const cases = [
  ["mixBytes", [17, 4113, 8211, 1, 1]],
  ["mixBytes", [17, 4113, 8211, 1, 1024]],
  ["mixBytes", [4114, 4113, 8211, 1, 1024]],
  ["mixBytes", [4113, 4114, 8211, 1, 1024]],
  ["mixBytes", [4113, 4113, 8211, 1, 1024]],
  ["mixBytes", [17, 4113, 4113, 1, 1024]],
  ["mixBytes", [17, memorySize - 31, 8211, 1, 1024]],
  ["mixBytes", [memorySize - 31, 4113, 8211, 1, 1024]],
  ["mixBytes", [4113, memorySize + 1, 8211, 0xffffffe1, 0xffffffff]],
  ["differenceRange", [2048, 6144, 10240, -2, 67]],
  ["differenceRange", [6145, 6144, 10240, -2, 67]],
  ["differenceRange", [2048, 6144, memorySize - 31, -2, 67]],
  ["differenceRange", [memorySize - 31, 6144, 10240, -2, 67]],
];

async function run(path) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("abort"); } },
  });
  api.memory.grow((memorySize - api.memory.buffer.byteLength) / 65536);
  const bytes = new Uint8Array(api.memory.buffer);
  return cases.map(([name, args]) => {
    for (let i = 0; i < bytes.length; ++i) bytes[i] = (i * 67) ^ (i >>> 7) ^ (i >>> 12);
    let trapped = false;
    try {
      api[name](...args);
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      trapped = true;
    }
    return { trapped, bytes: bytes.slice() };
  });
}

const expected = await run(stock);
assert.ok(expected.some(result => result.trapped));
for (const path of candidates) assert.deepEqual(await run(path), expected, path);
console.log("Indexed saturation preserves signed ranges, byte tails, aliasing, wrap fallback, and pre-trap writes.");
