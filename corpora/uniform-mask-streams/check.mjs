import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [, , plain, ...candidates] = process.argv;
assert.ok(plain && candidates.length);
const apis = await Promise.all([plain, ...candidates].map(async file => {
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  return instance.exports;
}));
const names = ["bitmapIntersection", "bitmapUnion", "bitmapDifference", "selectBytes", "minBytes", "maxWords", "multiplyWords"];
const size = 262144;
const initialSizes = apis.map(api => api.memory.grow(size / 65536) * 65536);
const bytes = new Uint8Array(size);
const dense = new Uint8Array(size);
let state = 1;
for (let i = 0; i < size; i++) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  dense[i] = state;
}

const samples = [
  ...[1023, 1024, 1025, 1031, 1032, 4099].map(count => [[1, 70017, 140033, 210001], count]),
  [[1, 70017, 140033, 210001], 257],
  [[140033, 70017, 140033, 210001], 2049],
  [[70017, 70017, 140033, 210001], 2049],
  [[210001, 70017, 140033, 210001], 2049],
  [[140034, 70017, 140033, 210001], 2049],
  [[140032, 70017, 140033, 210001], 2049],
  [[70017, 70017, 70017, 70017], 2049],
  [[1, 70017, 140033, 140049], 2049],
  ...[0, 1, 2, 3].flatMap(position => [0, 1].map(skew => {
    const locations = [1, 70017, 140033, 210001];
    locations[position] = size - 16 * 1025 + skew;
    return [locations, 1025];
  })),
  [[1, 70017, size - 257, 210001], 0xffffffff],
];

for (const name of names) {
  for (const [locations, count] of samples) {
    for (const fixture of ["alternating", "zero", "ones", "dense"]) {
      bytes.set(dense);
      const mask = locations[2];
      for (let offset = 0; offset < Math.min(16 * count, size - mask); offset++) {
        if (fixture === "zero") bytes[mask + offset] = 0;
        if (fixture === "ones") bytes[mask + offset] = 255;
        if (fixture === "alternating" && Math.floor(offset / 4096) % 3 !== 2)
          bytes[mask + offset] = Math.floor(offset / 4096) & 1 ? 255 : 0;
      }
      // Put a nonuniform byte at the end of a group whose scalar probe
      // sees all zeros. Only a complete group may authorize a shortcut.
      if (fixture === "alternating" && mask + 127 < size) bytes[mask + 127] = 33;
      const outputs = apis.map((api, j) => {
        const base = initialSizes[j];
        const view = new Uint8Array(api.memory.buffer, base, size);
        view.set(bytes);
        let trapped = false;
        try {
          api[name](...locations.map(offset => base + offset), count);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return { trapped, view };
      });
      for (const output of outputs.slice(1)) {
        assert.equal(output.trapped, outputs[0].trapped, `${name} ${fixture} ${locations} ${count}`);
        assert.ok(Buffer.from(output.view.buffer, output.view.byteOffset, size)
          .equals(Buffer.from(outputs[0].view.buffer, outputs[0].view.byteOffset, size)),
        `${name} ${fixture} ${locations} ${count}`);
      }
    }
  }
}
console.log("Uniform-mask fills and copies match stock SIMD for mixed groups, all aliases, and writes before traps.");
