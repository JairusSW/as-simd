import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, ...profiles] = process.argv.slice(2);
const modules = await Promise.all(profiles.map(async name => {
  const wasm = readFileSync(`${dir}/${name}.wasm`);
  const { instance } = await WebAssembly.instantiate(wasm);
  if (!instance.exports.memory.buffer.byteLength) instance.exports.memory.grow(1);
  return instance.exports;
}));

let rng = 187403;
function next() {
  rng = Math.imul(rng, 1664525) + 1013904223 | 0;
  return rng >>> 0;
}
for (let trial = 0; trial < 256; trial++) {
  const bytes = Uint8Array.from({ length: 256 }, () => next() >>> 24);
  const counter = BigInt(next()) | BigInt(next()) << 32n;
  const length = next() % 65;
  const flags = next();
  const offsets = [
    [1, 67, 171], [1, 67, 69], [1, 67, 4], [1, 2, 7],
    [1, 67, 229], [236, 67, 1], [1, 231, 67],
    [1, 67, 224 + trial % 36], [224 + trial % 36, 67, 1], [1, 192 + trial % 68, 1],
  ];
  for (const [cv, input, out] of offsets) {
    const [expected, ...results] = modules.map(e => {
      const base = e.memory.buffer.byteLength - bytes.length;
      const view = new Uint8Array(e.memory.buffer, base);
      view.set(bytes);
      let trapped = false;
      try {
        (e.compressCV ?? e.mixWords)(base + cv, base + input, counter, length, flags, base + out);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, view.slice()];
    });
    for (const result of results) assert.deepEqual(result, expected);
  }
}
console.log("Mixing states, overlapping buffers and partial writes matched the scalar variants.");
