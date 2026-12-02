import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modes = ["masks", "scalar", "vector"];
const files = [
  ...modes.map((mode) => "byte-count-" + mode),
  "index-native",
  "index-x64",
];
const variants = await Promise.all(
  files.map(async (name) => {
    const { instance } = await WebAssembly.instantiate(
      readFileSync("build/corpora/" + name + ".wasm"),
    );
    const api = instance.exports;
    api.memory.grow(1);
    return api;
  }),
);
const names = Object.keys(variants[0]).filter(
  (k) => typeof variants[0][k] === "function",
);
for (const distribution of ["mixed", "spaces", "letters", "alternating"]) {
  const input = Uint8Array.from({ length: 16384 }, (_, i) =>
    distribution === "spaces"
      ? 32
      : distribution === "letters"
        ? 65
        : distribution === "alternating"
          ? [13, 0xff][i & 1]
          : (i * 73 + (i >> 5)) & 255,
  );
  for (const api of variants)
    new Uint8Array(api.memory.buffer, 1, input.length).set(input);
  for (const blocks of [
    0, 1, 3, 4, 63, 64, 65, 127, 128, 129, 255, 256, 257, 1024,
  ]) {
    for (const name of names) {
      const expected = variants[3][name](1, blocks);
      for (const api of variants)
        assert.equal(
          api[name](1, blocks),
          expected,
          distribution + " " + name + " " + blocks,
        );
    }
  }
}
console.log(
  "All ten byte counters matched plain SIMD at batch boundaries and on dense, sparse, and mixed inputs.",
);
