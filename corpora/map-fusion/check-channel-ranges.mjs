import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = [];
for (const file of process.argv.slice(2)) {
  const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = exports.memory.grow(1) * 65536;
  variants.push({ exports, base });
}
assert.ok(variants.length >= 2);
const byteMap = "rangedByteChannelMap";
const blockMap = "rangedBlockChannelMap";
const cases = [];
for (const [dst, src] of [[1024, 2048], [2051, 2048], [2044, 2048], [2048, 2048]]) {
  for (const [first, end] of [[2, 2], [51, 9], [3, 17], [1, 146], [37, 228]]) {
    cases.push([byteMap, dst, src, first, end]);
  }
  for (const [first, end] of [[3, 3], [4, 2], [-6, -1], [-4, 7], [3, 19]]) {
    cases.push([blockMap, dst, src, first, end]);
  }
}
cases.push(
  [byteMap, 65504, 2048, 7, 124],
  [byteMap, 2048, 65504, 7, 124],
  [byteMap, 65536, 2048, 0xffffffe0, 0xffffffff],
  [blockMap, 65504, 2048, -1, 7],
  [blockMap, 2048, 65504, -1, 7],
);
for (const [name, dst, src, first, end] of cases) {
  const results = variants.map(({ exports, base }) => {
    const memory = new Uint8Array(exports.memory.buffer, base, 65536);
    for (let i = 0; i < memory.length; i++) memory[i] = (i * 73 + (i >>> 2)) & 255;
    let trapped = false;
    try {
      exports[name](base + dst, base + src, first, end);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
      trapped = true;
    }
    return { trapped, memory: memory.slice() };
  });
  for (const result of results.slice(1)) {
    assert.deepEqual(result, results[0], `${name} dst=${dst} src=${src} first=${first} end=${end}`);
  }
}
console.log("Byte and block ranges preserve empty spans, wrapped addresses, overlap, and writes before traps.");
