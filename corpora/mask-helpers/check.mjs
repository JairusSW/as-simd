import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = process.argv[2];
const names = ["plain", "control", "auto", "hand", "range", "simd-control", "simd-range",
  "pcm-simd", "pcm-mix1", "pcm-mix2", "pcm-gp", "scratch-control", "scratch"];
const modules = await Promise.all(names.map(async name => {
  const bytes = readFileSync(dir + "/" + name + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("abort"); } },
  });
  const start = api.__pin(api.__new(65568, 1));
  return { bytes, api, start };
}));
assert.notDeepEqual(modules[1].bytes, modules[2].bytes);
assert.notDeepEqual(modules[2].bytes, modules[4].bytes);
assert.notDeepEqual(modules[5].bytes, modules[6].bytes);
assert.notDeepEqual(modules.at(-2).bytes, modules.at(-1).bytes);
const input = new Uint8Array(65568);
const samples = new DataView(input.buffer);
let state = 52;
const kernels = ["structuralMasks", "nonAsciiBlocks", "quietBlocks"];
for (let trial = 0; trial < 30; trial++) {
  for (let i = 0; i < input.length; i += 2) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    samples.setInt16(i, trial % 2 ? (state >>> 10) % 1026 - 513 : state >> 16, true);
  }
  for (const { api, start } of modules) new Uint8Array(api.memory.buffer, start, input.length).set(input);
  for (const kernel of kernels) {
    const calls = modules.flatMap(({ api, start }) =>
      api[kernel] ? [api[kernel](start + (trial & 15), 4096 - (trial & 7))] : []);
    for (const result of calls) assert.equal(result, calls[0], kernel);
  }
}
for (const [index, { api, start }] of modules.entries()) {
  if (names[index] === "control") continue;
  const capacity = api.memory.buffer.byteLength;
  for (const kernel of kernels) {
    if (!api[kernel]) continue;
    assert.equal(api[kernel](start, 0), 0);
    api[kernel](start + 1, 4096);
    assert.throws(() => api[kernel](capacity - 8, 1), WebAssembly.RuntimeError);
  }
  assert.equal(api.memory.buffer.byteLength, capacity, names[index]);
}
console.log("Masks, boolean reductions, unaligned loads, and traps matched native SIMD.");
