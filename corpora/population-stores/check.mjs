import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, ...profiles] = process.argv.slice(2);
const shifted = profiles[0] === "--offsets";
if (shifted) profiles.shift();
const kernels = shifted ? { markShifted: (a, b) => a | b } : {
  markIntersection: (a, b) => a & b,
  markChange: (a, b) => a ^ b,
  markUnion: (a, b) => a | b,
};
const [to, fromA, fromB] = shifted ? [23, 8, 3] : [0, 0, 0];
const counts = Uint8Array.from({ length: 256 }, (_, byte) => byte.toString(2).replace(/0/g, "").length);
const size = 16384;
let state = 0x2b4d3419;
const input = Uint8Array.from({ length: size }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
for (const profile of profiles.length ? profiles : ["plain", "control", "hand", "simd", "gp", "mixed"]) {
  const bytes = readFileSync(dir + "/" + profile + ".wasm");
  const module = b.readBinary(bytes);
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  const memory = new Uint8Array(exports.memory.buffer, base, size);
  for (const [name, combine] of Object.entries(kernels)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    if (profile === "simd" || profile === "mixed") assert.match(body, /i8x16\.popcnt\b/, name);
    if (profile === "gp" || profile === "mixed") assert.match(body, /memory\.size\b/, name);
    if (profile.endsWith("words")) {
      assert.match(body, /i64\.store\b/, name);
      assert.match(body, /i64\.popcnt\b/, name);
      assert.match(body, /v128\.store\b/, name + " must keep full-width fallback stores");
    } else assert.doesNotMatch(body, /i64\.store\b/, name + " must keep full-width stores");
    for (const [dst, left, right, blocks] of [
      [921, 31, 5357, 0], [8447, 31, 5357, 1], [8447, 31, 5357, 5],
      [8447, 31, 5357, 123], [8447, 31, 5357, 124],
      [8447, 31, 5357, 125], [8447, 31, 5357, 249], [31, 31, 5357, 249],
      [32, 31, 5357, 249], [31, 32, 5357, 249], [5364, 31, 5357, 249],
      [47, 31, 5357, 249], [31, 47, 5357, 249], [5341, 31, 5357, 249],
      [15, 31, 5357, 249], [16, 31, 5357, 249], [17, 31, 5357, 249],
      [8447, 31, 30, 249], [size - 2001, 31, 5357, 126],
      [31, size - 2001, 5357, 126], [31, 5357, size - 2001, 126],
    ]) {
      const expected = input.slice();
      memory.set(input);
      let sum = 0, block = 0;
      for (; block < blocks; block++) {
        const at = block * 16;
        if (Math.max(dst + to, left + fromA, right + fromB) + at + 16 > size) break;
        const result = Uint8Array.from({ length: 16 }, (_, lane) =>
          combine(expected[left + fromA + at + lane], expected[right + fromB + at + lane]));
        for (const byte of result) sum += counts[byte];
        expected.set(result, dst + to + at);
      }
      const run = () => exports[name](base + dst, base + left, base + right, blocks);
      const label = profile + "/" + name + "/" + [dst, left, right, blocks].join(",");
      if (block < blocks) assert.throws(run, WebAssembly.RuntimeError, label);
      else assert.equal(run() >>> 0, sum, label);
      assert.deepEqual(memory, expected, label);
    }
  }
  module.dispose();
}
