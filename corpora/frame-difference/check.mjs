import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const moduleBytes = mode => readFileSync("build/corpora/frame-difference/" + mode + ".wasm");
assert.deepEqual(moduleBytes("auto"), moduleBytes("hand"));
for (const mode of ["plain", "hand", "auto", "saturated"]) {
  const { instance } = await WebAssembly.instantiate(moduleBytes(mode));
  const { memory } = instance.exports;
  memory.grow(7);
  const data = new DataView(memory.buffer);
  const a = 4097, b = a + 131073, dst = b + 131073;
  for (const bits of [8, 16]) {
    const size = bits / 8;
    const top = 2 ** bits - 1;
    const write = bits === 8 ? "setUint8" : "setUint16";
    const read = bits === 8 ? "getUint8" : "getUint16";
    const cases = bits === 8 ? [0] : [0, 1, 32767, 32768, 65534, 65535, -1];
    for (const other of cases) {
      for (let i = 0; i < 65536; i++) {
        data[write](a + i * size, bits === 8 ? i >>> 8 : i, true);
        data[write](b + i * size, bits === 8 ? i & 255 : other < 0 ? top - i : other, true);
      }
      for (const sign of ["U", "I"]) {
        const sample = sign === "U" ? read : bits === 8 ? "getInt8" : "getInt16";
        instance.exports["residual" + sign + bits](dst, a, b, 65536 * size / 16);
        for (let i = 0; i < 65536; i++) {
          const offset = i * size;
          assert.equal(data[read](dst + offset, true),
            Math.abs(data[sample](a + offset, true) - data[sample](b + offset, true)));
        }
      }
    }
  }
}
console.log("All frame differences matched their scalar oracle and auto matched hand byte for byte.");
