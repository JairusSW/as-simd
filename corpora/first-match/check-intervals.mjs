import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
  const base = api.memory.grow(2) * 65536;
  return { api, base, memory: new DataView(api.memory.buffer) };
}));
assert.ok(modules.length >= 2);

for (const [name, width, min, max, bits] of [
  ["channelRun", 1, 192, 206, 8],
  ["codeUnitRun", 2, 48, 57, 16],
  ["taggedRun", 4, 0xffffff00, 0xffffff7f, 32],
]) {
  const write = (memory, address, value) => memory[`setUint${bits}`](address, value, true);
  for (const { api, base, memory } of modules) {
    for (const alignment of [0, 1, 7]) {
      const start = base + 65520 + alignment;
      for (let i = 0; i < 64; i++) write(memory, start + width * i, min + (i & 1));
      // Test all partial lengths and every bad lane in consecutive words
      // and vector probes, including starts that cross a page boundary.
      for (let length = 0; length < width * 64; length++)
        assert.equal(api[name](start, start + length), start + length - length % width, name);
      for (let i = 0; i < 64; i++) {
        for (const invalid of [0, min - 1, max + 1, 2 ** bits - 1]) {
          const address = start + width * i;
          write(memory, address, invalid);
          assert.equal(api[name](start, start + width * 64), address, name);
        }
        write(memory, start + width * i, max);
      }
      assert.equal(api[name](start, start + width * 64), start + width * 64, name);
      assert.equal(api[name](start, start - 1), start, name);
    }
    const end = memory.byteLength;
    for (const readable of [8, 16, 24, 32, 40]) {
      const start = end - readable;
      for (let at = start; at < end; at += width) write(memory, at, min);
      for (let at = start; at < end; at += width) {
        write(memory, at, min - 1);
        assert.equal(api[name](start, end + 64), at, name);
        write(memory, at, min);
      }
      assert.throws(() => api[name](start, end + 64), WebAssembly.RuntimeError, name);
    }
    assert.throws(() => api[name](end - 7, end + 16), WebAssembly.RuntimeError, name);
  }
}
console.log("Packed interval scans matched all lane positions, page seams, incomplete tails, and early exits before traps.");
