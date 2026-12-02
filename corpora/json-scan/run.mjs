import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [baseline, candidate] = process.argv.slice(2);
const bytes = Uint8Array.from(
  { length: 65536 },
  (_, i) => (i * 173 + 41) & 255,
);
const oracle = bytes.reduce(
  (sum, c) => sum + (c < 32 || c === 34 || c === 92),
  0,
);
const programs = [];
for (const path of [baseline, candidate]) {
  const { instance } = await WebAssembly.instantiate(readFileSync(path));
  const { memory, countEscapes } = instance.exports;
  const base = memory.grow(1) * 65536;
  new Uint8Array(memory.buffer, base).set(bytes);
  for (let i = 0; i < 100; i++)
    assert.equal(countEscapes(base, bytes.length / 16), oracle);
  programs.push(() => countEscapes(base, bytes.length / 16));
}
const samples = [];
for (let round = 0; round < 11; round++) {
  const elapsed = [];
  for (const index of round % 2 ? [1, 0] : [0, 1]) {
    let sum = 0;
    const start = performance.now();
    for (let call = 0; call < 2048; call++) sum += programs[index]();
    elapsed[index] = performance.now() - start;
    assert.equal(sum, oracle * 2048);
  }
  samples.push(elapsed);
}
const ratios = samples.map(([a, b]) => a / b).sort((a, b) => a - b);
console.log(
  JSON.stringify({
    arch: process.arch,
    node: process.version,
    samples,
    medianSpeedup: ratios[5],
  }),
);
