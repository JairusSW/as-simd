import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = await Promise.all(process.argv.slice(2).map(async (path) => ({
  path,
  ...await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  }),
})));
const [plain, ...candidates] = modules;
assert.ok(plain && candidates.length);
for (const { instance } of modules) instance.exports.memory.grow(2);
const base = plain.instance.exports.memory.buffer.byteLength - 131072;
const limit = base + 131072;
const seed = new Uint8Array(131072);
let rng = 0xf3adc9d1;
for (let i = 0; i < seed.length; i++) {
  rng = Math.imul(rng, 1664525) + 1013904223 | 0;
  seed[i] = rng >>> 24;
}
function run({ instance }, name, args) {
  const bytes = new Uint8Array(instance.exports.memory.buffer, base);
  bytes.set(seed);
  try {
    instance.exports[name](...args);
    return [false, bytes];
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    return [true, bytes];
  }
}
for (const name of ["exposureAndHighlights", "mixAndResidual", "gainAndConjugate"]) {
  const a = base + 3;
  const b = base + 20007;
  const left = base + 40011;
  const right = base + 60019;
  for (const count of [0, 1, 3, 4, 5, 7, 8, 9, 31, 128, 1027]) {
    const last = limit - count * 16;
    const layouts = [
      [left, right, a, b], [left, right, a, a],
      [a + 1, right, a, b], [left, a - 1, a, b],
      [left, b + 1, a, b], [left, left, a, b], [left, left + 1, a, b],
      [left, last, a, b], [left, last + 1, a, b],
      [left, right, last, b], [left, right, last + 1, b],
      [left, right, a, last + 1], [last + 1, right, a, b],
      [left, right, 0xfffffff8, b],
    ];
    for (const layout of layouts) {
      const args = [...layout, count];
      const expected = run(plain, name, args);
      for (const candidate of candidates) {
        const [trap, bytes] = run(candidate, name, args);
        const label = `${candidate.path}: ${name}(${args})`;
        assert.equal(trap, expected[0], label);
        assert.equal(Buffer.compare(bytes, expected[1]), 0, label);
      }
    }
  }
}
console.log(`Checked ${candidates.length} variants against plain SIMD, including overlapping and trapping calls`);
