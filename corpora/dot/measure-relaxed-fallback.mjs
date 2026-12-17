import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const module = readFileSync(process.argv[2]);
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(module);
const profiles = ["automatic", "pairwise", "splitParity", "splitHalves"];
const mib = 1 << 20;
const memory = new Uint8Array(api.memory.buffer);
for (let i = 0, seed = 12909; i < 3 * mib; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  memory[i] = seed >>> 24;
}

for (const bytes of [65536, mib]) {
  const run = (name, destination) =>
    api["scan_" + name](destination, 0, mib, 2 * mib, bytes);
  profiles.forEach((name, i) => run(name, (3 + i) * mib));
  const reference = memory.subarray(3 * mib, 3 * mib + bytes);
  for (let i = 4; i <= 6; i++) {
    assert.equal(
      Buffer.compare(reference, memory.subarray(i * mib, i * mib + bytes)),
      0,
    );
  }
  const words = new DataView(memory.buffer);
  for (let offset = 0; offset < bytes; offset += 4) {
    let sum = words.getInt32(2 * mib + offset, true);
    for (let j = offset; j < offset + 4; j++)
      sum += words.getInt8(j) * words.getInt8(mib + j);
    assert.equal(words.getInt32(3 * mib + offset, true), sum | 0);
  }
  const samples = Object.fromEntries(profiles.map((name) => [name, []]));
  const repetitions = (32 * mib) / bytes;
  for (let sample = 0; sample < 24; sample++) {
    for (let i = 0; i < profiles.length; i++) {
      const name = profiles[(sample + i) % profiles.length];
      const start = performance.now();
      for (let k = 0; k < repetitions; k++) run(name, 3 * mib);
      if (sample >= 4) samples[name].push(32000 / (performance.now() - start));
    }
  }
  console.log(JSON.stringify({ bytes, samples }));
}
