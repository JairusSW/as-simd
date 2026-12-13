import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file =>
  (await WebAssembly.instantiate(readFileSync(file), { env: { abort() { throw Error("abort"); } } })).instance.exports));
const size = 65536;
const inputs = [
  Uint8Array.from({ length: size }, (_, i) => (173 * i + (i >> 3)) & 255),
  Uint8Array.from({ length: size }, (_, i) => 128 | ((113 * i) & 127)),
  new Uint8Array(size).fill(255),
];
for (const api of variants) api.memory.grow(1);
for (const name of ["readOr", "readAndSnapshot", "readRepeated", "readAltered", "readShadowed"]) {
  for (const offset of [17, 113, size - 19, size - 18, size - 11, 0xfffffffd]) {
    for (const input of inputs) {
      const outputs = variants.map(api => {
        const bytes = new Uint8Array(api.memory.buffer);
        const base = bytes.length - size;
        bytes.set(input, base);
        bytes[17] = 0;
        let result;
        try {
          result = api[name](offset > size ? offset : base + offset);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
        }
        return [result, bytes[17], bytes.slice(base)];
      });
      for (const output of outputs.slice(1)) assert.deepEqual(output, outputs[0], [name, offset].join("/"));
    }
  }
}
console.log("Packed reductions preserve signed results, snapshots, shadowing, and traps.");
