import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const onlyHalfwords = process.argv.includes("--halfwords");
const variants = await Promise.all(process.argv.slice(2).filter(file => file !== "--halfwords").map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file),
    { env: { abort() { throw Error("abort"); } } });
  const base = api.memory.grow(1) * 65536;
  return { api, base };
}));
const data = Uint8Array.from({ length: 65536 }, (_, i) => i * 173 ^ (i >> 7));
const edge = data.length - 23;
const kernels = ["splitStereo", "splitStereoRightFirst",
  "splitByteStereo", "splitByteStereoRightFirst", "splitHalfwordStereo", "splitHalfwordStereoRightFirst"]
  .filter(name => name in variants[0].api);
assert.ok(kernels.length);
for (const name of kernels) {
  const halfwords = onlyHalfwords || name.includes("Halfword");
  const rightFirst = name.endsWith("RightFirst");
  const sourceA = halfwords && rightFirst ? 16 : 0;
  const sourceB = halfwords && !rightFirst ? 16 : 0;
  for (const blocks of [0, 1, 3, 63, 130]) {
    for (const [left, right, a, b] of [
      [17, 2501, 5003, 7501], [2493, 2501, 5003, 7501], [2501, 2501, 5003, 7501],
      [5005, 7501, 5003, 7501], [17, 5002, 5003, 7501],
      [edge, 2501, 5003, 7501], [17, edge, 5003, 7501],
      [17, 2501, edge, 7501], [17, 2501, 5003, edge],
      [17, 2501, edge - sourceA, 7501], [17, 2501, 5003, edge - sourceB],
    ]) {
      const expected = data.slice();
      let trapped = false;
      for (let block = 0; block < blocks; ++block) {
        const offset = block * 16;
        const readA = a + sourceA + offset, readB = b + sourceB + offset;
        if (Math.max(readA, readB) + 16 > data.length) {
          trapped = true;
          break;
        }
        const input = [...expected.slice(readA, readA + 16), ...expected.slice(readB, readB + 16)];
        for (const channel of rightFirst ? [1, 0] : [0, 1]) {
          const dst = (channel ? right : left) + offset;
          if (dst + 16 > data.length) {
            trapped = true;
            break;
          }
          expected.set(Uint8Array.from({ length: 16 }, (_, lane) =>
            input[halfwords ? (lane >> 1) * 4 + (lane & 1) + channel * 2 : lane * 2 + channel]), dst);
        }
        if (trapped) break;
      }
      const scratches = variants.map(({ api, base }) => {
        const memory = new Uint8Array(api.memory.buffer, base, data.length);
        memory.set(data);
        api.seedScratch?.();
        const invoke = () => api[name](base + left, base + right, base + a, base + b, blocks);
        if (trapped) assert.throws(invoke, WebAssembly.RuntimeError, name);
        else invoke();
        assert.deepEqual(memory, expected, name);
        return [api.vectorScratch?.(), api.byteScratch?.(), api.halfwordScratch?.()];
      });
      for (const scratch of scratches.slice(1)) assert.deepEqual(scratch, scratches[0], name);
    }
  }
  if (halfwords) {
    for (const { api, base } of variants) {
      const memory = new Uint8Array(api.memory.buffer, base, data.length);
      memory.set(data);
      // A Wasm load immediate extends the address instead of wrapping it.
      const high = 0xfffffff8;
      const a = rightFirst ? high : base + 5003;
      const b = rightFirst ? base + 7501 : high;
      assert.throws(() => api[name](base + 17, base + 2501, a, b, 1), WebAssembly.RuntimeError);
      assert.deepEqual(memory, data, name);
    }
  }
}
console.log("Both stereo orders matched the scalar oracle through overlap, partial writes, and live scratch.");
