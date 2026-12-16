import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
assert.ok(files.length >= 2);
const variants = await Promise.all(files.map(async file => {
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("unexpected AssemblyScript abort"); } },
  });
  const { memory } = instance.exports;
  const base = memory.grow(4) * 65536;
  return { api: instance.exports, memory, base };
}));
const span = 4 * 65536;
const initial = new Uint8Array(span);
let state = 0xd15ea5e;
for (let i = 0; i < initial.length; i++) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  initial[i] = state >>> 24;
}

const cases = [];
for (const blocks of [0, 1, 7, 8, 9, 255, 256, 257, 4096, 4097]) {
  for (const shift of [-1, 0, 1, 31, 32, 63, 64, 95, 96, 99, 127, 128, 129, 159, 160, 161, 162, 163, 164, 256]) {
    cases.push([1025 + shift, 1025, 131073, blocks], [1025 + shift, 131073, 1025, blocks]);
  }
}
// Trap after one or more completed writes, with either input or the
// destination reaching the exact end of linear memory first.
for (const room of [0, 15, 16, 17, 63, 128, 163, 256]) {
  cases.push([span - room, 1024, 131072, 4097]);
  cases.push([1024, span - room, 131072, 4097]);
  cases.push([1024, 131072, span - room, 4097]);
  cases.push([span - room, span - room - 256, 1024, 4097]);
  cases.push([span - room, 1024, span - room - 256, 4097]);
}

for (const name of Object.keys(variants[0].api).filter(name => !name.startsWith("__") &&
  typeof variants[0].api[name] === "function")) {
  for (const [dst, a, b, blocks] of cases) {
    let expected;
    for (const { api, memory, base } of variants) {
      const bytes = new Uint8Array(memory.buffer, base, span);
      bytes.set(initial);
      let trapped = false;
      try {
        api[name](base + dst, base + a, base + b, blocks);
      } catch (error) {
        if (!(error instanceof WebAssembly.RuntimeError)) throw error;
        trapped = true;
      }
      if (expected === undefined) expected = { trapped, bytes: Buffer.from(bytes) };
      else {
        assert.equal(trapped, expected.trapped, `${name} ${dst} ${a} ${b} ${blocks}`);
        assert.ok(expected.bytes.equals(bytes), `${name} ${dst} ${a} ${b} ${blocks} output differs`);
      }
    }
  }
}
console.log("Forward and backward overlap, tile boundaries, and partial stores before traps match stock SIMD.");
