import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base, 65536);
  for (const fill of [
    i => (i * 73 + (i >>> 3)) & 255,
    i => [91, 93, 123, 125][i & 3],
    i => i & 1 ? 34 : 125,
  ]) {
    bytes.set(Uint8Array.from(bytes, (_, i) => fill(i)));
    for (const [name, quotes] of [["countBrackets", false], ["countBracketsOrQuotes", true]]) {
      for (const blocks of [0, 1, 127, 128, 129, 255, 256, 257]) {
        for (const offset of [3, 65536 - blocks * 16]) {
          let expected = 0;
          for (const c of bytes.subarray(offset, offset + blocks * 16))
            expected += Number(c === 91 || c === 93 || c === 123 || c === 125 || (quotes && c === 34));
          assert.equal(api[name](base + offset, blocks), expected, `${file} ${name} ${offset} ${blocks}`);
        }
        if (blocks) assert.throws(() => api[name](base + 65537 - blocks * 16, blocks), WebAssembly.RuntimeError);
      }
    }
  }
}
console.log("Structural scans matched the byte oracle at batch cutoffs, on all-match lanes, and at memory boundaries.");
