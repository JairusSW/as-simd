import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [dir, checkout, ...profiles] = process.argv.slice(2);
const require = createRequire(resolve(checkout, "package.json"));
const { blake3 } = await import(pathToFileURL(require.resolve("@noble/hashes/blake3.js")).href);
const maximum = 1024 * 1024;
const variants = await Promise.all(profiles.map(async name => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(join(dir, name + ".wasm")), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const address = api.__new ? api.__pin(api.__new(maximum + 64, 1)) :
    api.memory.grow(Math.ceil((maximum + 64) / 65536)) * 65536;
  return { name, api, address };
}));
assert.ok(variants.length > 1);

let state = 0x193e9107;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state;
}
const lengths = new Set([0, 1, maximum]);
for (const gap of [64, 1024, 2048, 3072, 4096, 5120, 6144, 8192, 65536, maximum]) {
  for (const delta of [-3, -2, -1, 0, 1, 2, 3]) {
    if (gap + delta <= maximum) lengths.add(gap + delta);
  }
}
for (let i = 0; i < 90; i++) lengths.add(next() % 32768);

for (const length of lengths) {
  const input = Uint8Array.from({ length }, () => next() >>> 24);
  const expected = blake3(input);
  for (const { name, api, address } of variants) {
    const src = address + (length & 15);
    const dst = address + maximum + 16;
    new Uint8Array(api.memory.buffer, src, length).set(input);
    api.hash(src, length, dst);
    assert.deepEqual(new Uint8Array(api.memory.buffer, dst, 32), expected, `${name} at ${length} bytes`);
  }
}
console.log(`Verified ${variants.length} BLAKE3 builds at ${lengths.size} lengths against @noble/hashes.`);
