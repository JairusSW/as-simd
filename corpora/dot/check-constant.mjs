import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const size = 65536;
const weights = {
  stereoPairs: [64, 63],
  adjacentContrast: [11, 11],
  asymmetricPairs: [0, 127, 3, 4, 0, 127, 3, 4, 5, 6, 127, 0, 5, 6, 127, 0],
  unsignedPairs: [24, 39],
  accumulateFourTaps: [1, 3, 3, 1],
};
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(4) * size + 1;
  const acc = src + size + 3;
  const dst = acc + size + 1;
  const bytes = new Uint8Array(api.memory.buffer);
  const view = new DataView(api.memory.buffer);
  for (let i = 0; i < size; i++) bytes[src + i] = i * 139 + (i >>> 8);
  for (let i = 0; i < size; i += 4)
    view.setUint32(acc + i, [0x7fffffff, 0x80000000, 0xfffffff1, 0][(i >>> 2) & 3], true);
  for (const [kernel, coeff] of Object.entries(weights)) {
    api[kernel](dst, src, acc, size / 16);
    const lanes = kernel === "accumulateFourTaps" ? 4 : 2;
    for (let i = 0; i < size; i += lanes) {
      let expected = lanes === 4 ? view.getInt32(acc + i, true) : 0;
      for (let j = i; j < i + lanes; j++) {
        const byte = kernel === "unsignedPairs" ? bytes[src + j] : view.getInt8(src + j);
        expected += byte * coeff[j % coeff.length];
      }
      const actual = lanes === 4 ? view.getInt32(dst + i, true) : view.getInt16(dst + i, true);
      assert.equal(actual, expected | 0, `${kernel} lane ${i}`);
    }
  }
}
