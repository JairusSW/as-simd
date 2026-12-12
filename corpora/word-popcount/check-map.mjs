import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const span = 65536;
const variants = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * span;
  return { api, base };
}));
const popcounts = Uint8Array.from({ length: 256 }, (_, byte) =>
  byte.toString(2).replaceAll("0", "").length);
const data = Uint8Array.from({ length: span }, (_, i) => (i * 139 + (i >>> 8)) & 255);

const operations = [
  ["intersectionCount", (a, b) => a & b, 255],
  ["unionCount", (a, b) => a | b, 255],
  ["xorCount", (a, b) => a ^ b, 255],
  ["xorLowNibbleCount", (a, b) => a ^ b, 15],
].filter(([name]) => name in variants[0].api);
assert.ok(operations.length > 0);
for (const [name, op, mask] of operations) {
  for (const blocks of [0, 1, 3, 7, 8, 9, 124, 127, 128, 129, 132, 255, 256, 257, 513]) {
    const a = 1, b = 12291, dst = 24581;
    const output = Uint8Array.from({ length: blocks * 16 }, (_, i) => op(data[a+i], data[b+i]));
    const expected = output.reduce((sum, byte) => sum + popcounts[byte & mask], 0);
    for (const { api, base } of variants) {
      const memory = new Uint8Array(api.memory.buffer, base, span);
      memory.set(data);
      assert.equal(api[name](base + dst, base + a, base + b, blocks), expected, name);
      assert.deepEqual(memory.slice(dst, dst + output.length), output, name);
      memory.fill(255);
      assert.equal(api[name](base + dst, base + a, base + b, blocks),
        popcounts[op(255, 255) & mask] * blocks * 16, name);
    }
  }
  for (const blocks of [0, 1, 7, 8, 9, 129]) {
    for (const [dst, a, b] of [[1, 1, 16385], [4, 1, 16385], [1, 4, 16385], [16390, 4, 16385],
      [span - 100, 1, 16385], [24576, span - 100, 1], [24576, 1, span - 100]]) {
      const outputs = variants.map(({ api, base }) => {
        const memory = new Uint8Array(api.memory.buffer, base, span);
        memory.set(data);
        let result;
        try {
          result = api[name](base + dst, base + a, base + b, blocks);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          result = "trap";
        }
        return [result, memory.slice()];
      });
      for (const output of outputs.slice(1)) assert.deepEqual(output, outputs[0], name);
    }
  }
}
console.log("Bitmap data and counts matched through batch boundaries, overlap, and traps.");
