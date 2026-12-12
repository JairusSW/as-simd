import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536 + 1;
  const view = new DataView(api.memory.buffer);
  const words = 512;
  const other = base + 8 * words, dst = other + 8 * words;
  for (let i = 0; i < words; ++i) {
    view.setBigUint64(base + 8*i, i === 1 ? -1n : BigInt(i) * 0x9e3779b97f4a7c15n, true);
    view.setBigUint64(other + 8*i, BigInt(i) * 0xc2b2ae3d27d4eb4fn, true);
  }
  for (const name of ["bitmapCardinality", "bitmapIntersection", "hammingDistance"]) {
    api[name](dst, base, other, words / 2);
    for (let i = 0; i < words; ++i) {
      const x = view.getBigUint64(base + i*8, true), y = view.getBigUint64(other + i*8, true);
      const word = name === "bitmapCardinality" ? x : name === "bitmapIntersection" ? x & y : x ^ y;
      const count = BigInt(word.toString(2).replaceAll("0", "").length);
      assert.equal(view.getBigUint64(dst + i*8, true), count, file + " " + name);
    }
  }
}
