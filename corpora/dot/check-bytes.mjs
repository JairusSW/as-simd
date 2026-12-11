import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const coefficients = [0, 127, 4, 6, 16, 31, 24, 35, 1, 127, 44, 19, 10, 21, 58, 23];
const size = 65536;
const signed = byte => (byte << 24) >> 24;
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(4) * size + 1;
  const weights = src + size + 3;
  const dst = weights + size + 1;
  const bytes = new Uint8Array(api.memory.buffer);
  const view = new DataView(api.memory.buffer);
  for (let i = 0; i < size; i++) {
    bytes[src + i] = i;
    bytes[weights + i] = i >>> 8;
  }
  for (const [kernel, lanes] of [["quantizedPairs", 2], ["quantizedQuads", 4], ["pixelFilter", 2], ["colorClipped", 2]]) {
    api[kernel](dst, src, weights, size / 16);
    for (let i = 0; i < size; i += lanes) {
      let expected = 0;
      for (let j = i; j < i + lanes; j++) {
        const x = bytes[src + j];
        if (kernel === "pixelFilter") expected += x * coefficients[j & 15];
        else if (kernel === "colorClipped") expected += x * 127;
        else expected += signed(x) * (bytes[weights + j] & 127);
      }
      const actual = lanes === 2 ? view.getInt16(dst + i, true) : view.getInt32(dst + i, true);
      assert.equal(actual, Math.min(expected, lanes === 2 ? 32767 : 2147483647), `${kernel} lane ${i}`);
    }
  }
}
