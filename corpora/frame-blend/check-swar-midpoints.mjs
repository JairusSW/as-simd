import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = process.argv[2];
const length = 65536;
for (const profile of ["plain", "polyfill", "control", "hand", "auto"]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.__pin(api.__new(length * 3 + 16, 1)) + 1;
  const a = base, b = base + length + 1, dst = base + 2 * length + 3;
  let data = new DataView(api.memory.buffer);
  for (let i = 0; i < length; ++i) {
    data.setUint8(a + i, i & 255);
    data.setUint8(b + i, i >>> 8);
  }
  for (const [name, signed] of [["blend8", false], ["pcmMidpoint8", true]]) {
    api[name](dst, a, b, length / 16);
    data = new DataView(api.memory.buffer);
    const read = offset => signed ? data.getInt8(offset) : data.getUint8(offset);
    for (let i = 0; i < length; ++i)
      assert.equal(read(dst + i), (read(a + i) + read(b + i) + 1) >> 1, profile + " " + name);
  }
  const boundaries = [0, 1, 255, 32767, 32768, 65535];
  for (let i = 0; i < length / 2; ++i) {
    data.setUint16(a + 2 * i, i * 40503, true);
    data.setUint16(b + 2 * i, i % 7 === 6 ? ~i : boundaries[i % 7], true);
  }
  for (const [name, signed] of [["blend16", false], ["pcmMidpoint16", true]]) {
    api[name](dst, a, b, length / 16);
    data = new DataView(api.memory.buffer);
    const read = offset => signed ? data.getInt16(offset, true) : data.getUint16(offset, true);
    for (let i = 0; i < length; i += 2)
      assert.equal(read(dst + i), (read(a + i) + read(b + i) + 1) >> 1, profile + " " + name);
  }
}
console.log("Midpoints matched all byte pairs and 32,768 halfword pairs for each signedness.");
