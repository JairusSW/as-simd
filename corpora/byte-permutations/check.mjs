import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = "build/corpora/byte-permutations/";
assert.deepEqual(
  readFileSync(dir + "compact.wasm"),
  readFileSync(dir + "hand-shuffle.wasm"),
);
for (const mode of [
  "plain",
  "hand",
  "hand-shuffle",
  "auto",
  "compact",
  "shuffle",
  "control",
]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(dir + mode + ".wasm"));
  api.memory.grow(1);
  const memory = new Uint8Array(api.memory.buffer);
  for (const [name, indices] of [
    ["mirrorRGBA", [14, 13, 12, 15, 10, 9, 8, 11, 6, 5, 4, 7, 2, 1, 0, 3]],
    ["unpack24", [2, 1, 0, -1, 5, 4, 3, -1, 8, 7, 6, -1, 11, 10, 9, -1]],
  ])
    for (let count = 0; count <= 12; count++)
      for (const delta of [-7, 0, 1, 257]) {
        for (let i = 0; i < 1024; i++) memory[i] = (i * 173 + 41) & 255;
        const expected = memory.slice(0, 1024);
        for (let i = 0; i < count; i++) {
          const p = 35 + 16 * i,
            original = expected.slice(p, p + 16);
          for (let lane = 0; lane < 16; lane++)
            expected[p + delta + lane] = original[indices[lane]] ?? 0;
        }
        api[name](35 + delta, 35, count);
        assert.deepEqual(memory.subarray(0, 1024), expected);
      }
}
console.log(
  "Both permutations matched the scalar oracle on disjoint and overlapping blocks.",
);
