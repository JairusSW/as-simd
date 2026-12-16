import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const full = args[0] === "--full-memory";
if (full) args.shift();
const [stock, ...candidates] = args;
assert.ok(stock && candidates.length);
const memorySize = full ? 0x100000000 : 65536 * 2;
const windows = full ? [[0, 0x50020], [memorySize - 64, memorySize]] : [[0, memorySize]];
const cases = full ? [
  ["mixBytes", [memorySize - 32, 0x20000, 0x40000, 0, 4097 * 16]],
  ["differenceRange", [0x20000, 0, 0x40000, -2, 4095]],
  ["mixBytes", [memorySize - 47, 0x20001, 0x40001, 0, 4097 * 16]],
] : [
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
  ["mixImplicit", [memorySize - 1, memorySize - 1, memorySize - 1, -1]],
  ["mixImplicit", [2048, 6144, 10240, 257]],
];

async function run(path) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("abort"); } },
  });
  api.memory.grow((memorySize - api.memory.buffer.byteLength) / 65536);
  const bytes = new Uint8Array(api.memory.buffer);
  return cases.map(([name, args]) => {
    for (const [start, end] of windows)
      for (let i = start; i < end; ++i) bytes[i] = (i * 67) ^ (i >>> 7) ^ (i >>> 12);
    let trapped = false;
    try {
      api[name](...args);
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      trapped = true;
    }
    return { trapped, bytes: windows.map(([start, end]) => bytes.slice(start, end)) };
  });
}

const expected = await run(stock);
assert.ok(expected.some(result => result.trapped));
assert.ok(expected.some(result => !result.trapped));
for (const path of candidates) assert.deepEqual(await run(path), expected, path);
console.log("Indexed saturation preserves signed ranges, byte tails, aliasing, wrap fallback, and pre-trap writes.");
