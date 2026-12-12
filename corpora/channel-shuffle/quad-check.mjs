import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const input = Uint8Array.from({ length: 4096 }, (_, i) => (i * 147) ^ (i >> 2));
const kernels = { extractRed: 0, extractAlpha: 3 };
const cases = [0, 1, 3, 4, 5, 7, 8, 31, 32, 64].flatMap(blocks =>
  [[17, 1003], [1002, 1003], [1003, 1003], [1004, 1003], [1034, 1003]]
    .map(([dst, src]) => ({ blocks, dst, src })));
cases.push(
  { blocks: 3, dst: 4096, src: 4096 },
  { blocks: 8, dst: 17, src: 4015 },
  { blocks: 8, dst: 4071, src: 17 },
);

for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path),
    { env: { abort() { throw new Error("abort"); } } });
  api.memory.grow(1);
  const base = api.memory.buffer.byteLength - input.length;
  const bytes = new Uint8Array(api.memory.buffer, base);
  for (const [name, channel] of Object.entries(kernels)) {
    for (const { blocks, dst, src } of cases) {
      bytes.set(input);
      const expected = input.slice();
      let trap = false;
      for (let block = 0; block + 4 <= blocks; block += 4) {
        const from = src + block * 16;
        const to = dst + block * 4;
        if (from + 64 > expected.length || to + 16 > expected.length) {
          trap = true;
          break;
        }
        const pixel = expected.slice(from, from + 64);
        for (let i = 0; i < 16; i++) expected[to + i] = pixel[4 * i + channel];
      }
      const call = () => api[name](base + dst, base + src, -1, blocks);
      if (trap) assert.throws(call, WebAssembly.RuntimeError, name);
      else call();
      assert.deepEqual(bytes, expected, `${path}: ${name} dst=${dst} src=${src} blocks=${blocks}`);
    }
  }
}
console.log("RGBA extraction matched the byte oracle through tails, overlap and memory traps.");
