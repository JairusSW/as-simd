import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const seed = Uint8Array.from({ length: 32768 }, (_, i) => (i * 197 + (i >>> 5)) & 255);
const variants = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const start = api.__pin(api.__new(seed.length, 1));
  return { api, start };
}));

for (const blocks of [0, 1, 63, 64, 65, 257]) {
  const length = blocks * 16;
  for (const [dst, src] of [[3, 8195], [8195, 3], [7, 7], [11, 7], [7, 11], [27, 7], [7, 27]]) {
    const jobs = [
      ["copyCursor", dst, base => [base + dst, base + src, blocks], -1],
      ["copyIndexed", dst + 48, base => [base + dst, base + src, 3, blocks + 3], blocks + 3],
      ["copyRemaining", dst + 7, base => [base + dst, base + src, 7, length + 20], length + 7],
      ["fillCursor", dst, base => [base + dst, 0xad, blocks], base => base + dst + length],
    ];
    for (const [name, offset, args, result] of jobs) {
      const expected = seed.slice();
      const source = src + offset - dst;
      for (let i = 0; i < length; i += 16) {
        if (name === "fillCursor") expected.fill(0xad, offset + i, offset + i + 16);
        else expected.set(expected.slice(source + i, source + i + 16), offset + i);
      }
      for (const { api, start } of variants) {
        new Uint8Array(api.memory.buffer, start, seed.length).set(seed);
        assert.equal(api[name](...args(start)), typeof result === "function" ? result(start) : result, name);
        assert.deepEqual(new Uint8Array(api.memory.buffer, start, seed.length), expected,
          `${name} dst=${dst} src=${src} blocks=${blocks}`);
      }
    }
  }
}
for (const { api, start } of variants) {
  assert.throws(() => api.copyCursor(start, 0x30000000, 65), WebAssembly.RuntimeError);
  assert.throws(() => api.copyRemaining(0x30000000, start, 7, 1060), WebAssembly.RuntimeError);
  assert.equal(api.copyIndexed(start, start, 100, 7), 100);
  assert.equal(api.copyRemaining(start, start, 100, 7), 100);
}
console.log("Forward bulk loops match the vector-by-vector oracle for overlaps, tails, and traps.");
