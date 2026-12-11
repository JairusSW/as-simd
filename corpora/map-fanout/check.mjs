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
    const value = instance.exports[name](...args);
    return [false, bytes, value];
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    return [true, bytes];
  }
}
const kernels = ["exposureAndHighlights", "mixAndResidual", "gainAndConjugate", "liveThree",
  "previewFingerprint", "mixFingerprint", "stereoLevelMix", "frameHighlightChanges",
  "pcmMixStatistics", "lumaBlendStatistics", "forwardStatisticsLive"];
for (const name of kernels.filter(name => typeof plain.instance.exports[name] === "function")) {
  const a = base + 3;
  const b = base + 20007;
  const left = base + 40011;
  const right = base + 60019;
  for (const count of [0, 1, 3, 4, 5, 7, 8, 9, 31, 63, 64, 65, 128, 1027]) {
    const last = limit - count * 16;
    const layouts = [
      [left, right, a, b], [left, right, a, a],
      [a, right, a, b], [b, right, a, b], [left, a, a, b],
      [a + 1, right, a, b], [left, a - 1, a, b],
      [left, b + 1, a, b], [left, left, a, b], [left, left + 1, a, b],
      [left, last, a, b], [left, last + 1, a, b],
      [left, right, last, b], [left, right, last + 1, b],
      [left, right, a, last + 1], [last + 1, right, a, b],
      [left, right, 0xfffffff8, b],
    ];
    const edgeLayouts = [
      [left, right, b, a], [left, left, b, a], [left, right, right + 1, a],
      [left, right, a + 1, a], [left, a + 1, b, a],
      [left, right, last, a], [left, right, last + 1, a],
      [left, right, b, last + 1], [left, last + 1, b, a],
    ];
    const dst = base + 80023;
    const joinLayouts = [
      [dst, left, right, a, b], [dst, left, right, a, a], [a, left, right, a, b],
      [dst, b, right, a, b], [dst, left, a, a, b], [dst, left, left, a, b],
      [right, left, right, a, b], [dst, left, left + 8, a, b],
      [a + 8, left, right, a, b], [dst, left, right, last, b],
      [dst, left, right, last + 1, b], [dst, left, right, a, last + 1],
      [dst, left, last + 1, a, b], [last + 1, left, right, a, b],
      [dst, left, right, a, 0xfffffff8],
    ];
    const shapes = plain.instance.exports[name].length === 6 ? joinLayouts : name === "liveThree" ? edgeLayouts : layouts;
    for (const layout of shapes) {
      const args = [...layout, count];
      const expected = run(plain, name, args);
      for (const candidate of candidates) {
        const [trap, bytes, value] = run(candidate, name, args);
        const label = `${candidate.path}: ${name}(${args})`;
        assert.equal(trap, expected[0], label);
        assert.equal(Buffer.compare(bytes, expected[1]), 0, label);
        assert.equal(value, expected[2], label);
      }
    }
  }
}
console.log(`Checked ${candidates.length} variants against plain SIMD, including overlapping and trapping calls`);
