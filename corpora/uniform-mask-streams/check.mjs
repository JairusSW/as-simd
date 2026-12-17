import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const large = files.includes("--large");
const equal = files.includes("--equal");
while (files[0] === "--large" || files[0] === "--equal") files.shift();
const [plain, ...candidates] = files;
assert.ok(plain && candidates.length);
const apis = await Promise.all([plain, ...candidates].map(async file => {
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  return instance.exports;
}));
const names = equal ? Object.keys(apis[0]).filter(name => !name.startsWith("__") && typeof apis[0][name] === "function") :
  ["bitmapIntersection", "bitmapUnion", "bitmapDifference", "selectBytes", "minBytes", "maxWords", "multiplyWords"];
assert.ok(names.length > 0);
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
if (equal) {
  const pointers = [1, 70017, 140033, 210001];
  for (const count of [4095, 4096, 4099, 4103]) samples.push([pointers, count]);
  samples.push([[70017, 70017, 140033, 210001], 4103], [[70018, 70017, 140033, 210001], 4103],
    [[1, 70017, size - 4099 * 16 + 1, 210001], 4099]);
}

for (const name of names) {
  for (const [locations, count] of samples) {
    const fixtures = equal ? ["equal", "striped", "dense"] :
      ["alternating", "zero", "ones", "dense", "left-zero", "left-ones", "left-alternating"];
    for (const fixture of fixtures) {
      bytes.set(dense);
      const mask = locations[fixture.startsWith("left-") ? 1 : 2];
      for (let offset = 0; offset < Math.min(16 * count, size - mask); offset++) {
        if (fixture === "zero" || fixture === "left-zero") bytes[mask + offset] = 0;
        if (fixture === "ones" || fixture === "left-ones") bytes[mask + offset] = 255;
        if (fixture.endsWith("alternating") && Math.floor(offset / 4096) % 3 !== 2)
          bytes[mask + offset] = Math.floor(offset / 4096) & 1 ? 255 : 0;
      }
      // Put a nonuniform byte at the end of a group whose scalar probe
      // sees all zeros. Only a complete group may authorize a shortcut.
      if (fixture.endsWith("alternating") && mask + 127 < size) bytes[mask + 127] = 33;
      if (fixture === "equal" || fixture === "striped") {
        const source = locations[1];
        const length = Math.min(count * 16, size - mask, size - source);
        for (let offset = 0; offset < length; offset += 4096) {
          if (fixture === "striped" && (offset / 4096) % 2) continue;
          bytes.copyWithin(mask + offset, source + offset, source + Math.min(length, offset + 4096));
        }
        if (length >= 64) bytes[mask + 63] ^= 1;
      }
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
console.log(equal ? "Residual maps match stock SIMD for equal runs, exact and partial aliases, and writes before traps." :
  "Uniform-mask fills and copies match stock SIMD for mixed groups, exact and partial aliases, and writes before traps.");

if (large) {
  const span = 1048576;
  const window = 5 * span;
  const bases = apis.map(api => api.memory.grow(window / 65536) * 65536);
  const initial = new Uint8Array(window);
  const spacing = span + 1024;
  const cases = [
    [[0, spacing, spacing * 2, spacing * 3], 65535],
    [[1, spacing + 1, spacing * 2 + 1, spacing * 3 + 1], 65536],
    [[1, spacing + 1, spacing * 2 + 1, spacing * 3 + 1], 65543],
    [[1, spacing + 1, window - 65543 * 16 + 1, spacing * 3 + 1], 65543],
    [[spacing + 1, spacing + 1, spacing * 2 + 1, spacing * 3 + 1], 65543],
    [[spacing + 2, spacing + 1, spacing * 2 + 1, spacing * 3 + 1], 65543],
    [[1, spacing + 1, spacing * 2 + 1, spacing * 3 + 1], 65543, 1],
    [[1, spacing + 1, window - 65543 * 16 + 1, spacing * 3 + 1], 65543, 1],
  ];
  for (const [locations, count, uniform = 2] of cases) {
    for (let offset = 0; offset < window; offset += size) initial.set(dense, offset);
    const mask = locations[uniform];
    const end = Math.min(window, mask + count * 16);
    for (let offset = mask; offset < end; offset += 4096) {
      const page = (offset - mask) / 4096;
      if (page % 4 === 3) continue;
      if (equal) {
        const other = locations[uniform === 1 ? 2 : 1];
        const start = other + offset - mask;
        initial.copyWithin(offset, start, start + Math.min(4096, end - offset));
      } else {
        initial.fill(page & 1 ? 255 : 0, offset, Math.min(end, offset + 4096));
      }
    }
    for (const name of names) {
      const outcomes = apis.map((api, index) => {
        const start = bases[index];
        const view = new Uint8Array(api.memory.buffer, start, window);
        view.set(initial);
        let trapped = false;
        try {
          api[name](...locations.map(offset => start + offset), count);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return { trapped, bytes: Buffer.from(view.buffer, view.byteOffset, view.byteLength) };
      });
      for (const outcome of outcomes.slice(1)) {
        assert.equal(outcome.trapped, outcomes[0].trapped, name);
        assert.ok(outcome.bytes.equals(outcomes[0].bytes), `${name} ${locations} ${count}`);
      }
    }
  }
  console.log("Large mask profiles match stock SIMD around the 1 MiB cutoff, including overlapping spans.");
}
