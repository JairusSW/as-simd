import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kernels = {
  lumaPairs: [1, false],
  gradientPairs: [1, true],
  colorPairs: [2, false],
  stereoPairs: [2, true],
};
const pairs = 1 << 16;
const extrema = [0, 1, 32767, 32768, 32769, 65534, 65535];
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(9) * 65536 + 1;
  const view = new DataView(api.memory.buffer);
  for (const [kernel, [width, signed]] of Object.entries(kernels)) {
    const bytes = pairs * 2 * width;
    const dst = src + bytes + 2;
    const input = new Uint8Array(view.buffer, src, bytes);
    if (width === 1) {
      for (let i = 0; i < pairs; i++) {
        input[2 * i] = i >>> 8;
        input[2 * i + 1] = i;
      }
    } else {
      for (let i = 0; i < pairs; i++) {
        view.setUint16(src + 4 * i, i, true);
        view.setUint16(src + 4 * i + 2, i % 2 ? (i * 7141 + 413) & 65535 : extrema[i % extrema.length], true);
      }
    }
    const get = width === 1 ? signed ? "getInt8" : "getUint8" : signed ? "getInt16" : "getUint16";
    const result = width === 1 ? signed ? "getInt16" : "getUint16" : signed ? "getInt32" : "getUint32";
    api[kernel](dst, src, 0, bytes / 16);
    for (let i = 0; i < bytes; i += 2 * width) {
      const expected = view[get](src + i, true) + view[get](src + i + width, true);
      assert.equal(view[result](dst + i, true), expected, `${file}/${kernel} byte ${i}`);
    }
  }
}
console.log("Packed widening sums match scalar results across all byte pairs and all halfword inputs.");
