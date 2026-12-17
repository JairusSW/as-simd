import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
assert.ok(files.length);
const round = Math.fround;
const operations = {
  audioDifference: (a, b) => round(a - b),
  audioMix: (a, b) => round(round(a * 0.625) + b),
  vectorBias: a => round(a + 1.25),
  vectorGain: a => round(a * 0.75),
};
const split = round(1 + 2 ** -23);
const edges = [
  [split, -round(split * 0.625)], [0, -0], [-0, -0], [1, 1], [-1, 0.125],
  [2 ** -149, 2 ** -149], [-(2 ** -149), -0], [2 ** -126, -(2 ** -127)],
  [3.4028234663852886e38, 3.4028234663852886e38], [-3.4028234663852886e38, -1],
  [Infinity, -Infinity], [-Infinity, Infinity], [NaN, 1], [1, NaN],
];

for (const path of files) {
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  const base = api.__pin(api.__new(8192, 1));
  for (const displacement of [0, 1]) {
    const a = base + displacement, b = a + 2048, dst = b + 2048;
    const blocks = 35;
    const samples = Array.from({ length: blocks * 4 }, (_, i) => edges[i % edges.length].map(round));
    for (const [name, expected] of Object.entries(operations)) {
      const inputs = new DataView(api.memory.buffer);
      for (const [i, [left, right]] of samples.entries()) {
        inputs.setFloat32(a + i * 4, left, true);
        inputs.setFloat32(b + i * 4, right, true);
      }
      api[name](dst, a, b, blocks);
      const outputs = new DataView(api.memory.buffer);
      for (const [i, pair] of samples.entries()) {
        assert.equal(outputs.getFloat32(dst + i * 4, true), expected(...pair), `${path}: ${name}, lane ${i}`);
      }
    }
  }
  api.__unpin(base);
}
