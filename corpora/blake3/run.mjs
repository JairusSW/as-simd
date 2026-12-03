import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";

const [dir, mode] = process.argv.slice(2);
const profiles = ["plain-simd", "upstream-swar", "optimized-simd"];
const checkPolyfill = mode === "check-polyfill";
if (checkPolyfill) profiles.push("polyfill", "optimized-swar");
const maxSize = 1024 * 1024;
const input = Uint8Array.from({ length: maxSize }, (_, i) => i % 251);
const variants = [];
for (const name of profiles) {
  const wasm = readFileSync(dir + "/" + name + ".wasm");
  const { instance } = await WebAssembly.instantiate(wasm, { env: { abort() { throw Error("abort"); } } });
  const { memory, hash } = instance.exports;
  const pages = Math.ceil((maxSize + 32) / 65536);
  const start = memory.grow(pages) * 65536;
  const bytes = new Uint8Array(memory.buffer);
  bytes.set(input, start);
  const run = size => hash(start, size, start + maxSize);
  const digest = () => Buffer.from(bytes.subarray(start + maxSize, start + maxSize + 32)).toString("hex");
  variants.push({ name, run, digest, sha256: createHash("sha256").update(wasm).digest("hex") });
}

const official = new Map([
  [0, "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"],
  [1024, "42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7"],
]);
for (const size of [0, 1, 63, 64, 65, 1023, 1024, 1025, 2047, 2048, 4095, 4096, 4097, 65536, maxSize]) {
  for (const variant of variants) variant.run(size);
  const expected = official.get(size) ?? variants[1].digest();
  for (const variant of variants) assert.equal(variant.digest(), expected, variant.name + " at " + size);
}
if (mode === "check" || checkPolyfill) {
  console.log("All BLAKE3 digests matched at chunk boundaries and both benchmark sizes.");
} else {
  assert.ok(mode === "forward" || mode === "reverse");
  if (mode === "reverse") variants.reverse();
  const provenance = { ...hostSnapshot(), arch: process.arch, order: mode };
  for (const size of [65536, maxSize]) {
    const calls = (2 * 1024 * 1024) / size;
    const samples = variants.map(() => []);
    for (let round = 0; round < 11; round++) {
      for (let i = 0; i < variants.length; i++) {
        const index = (i + round) % variants.length;
        const start = performance.now();
        for (let j = 0; j < calls; j++) variants[index].run(size);
        if (round >= 2) samples[index].push(performance.now() - start);
      }
    }
    variants.forEach(({ name, sha256 }, i) => {
      const median = [...samples[i]].sort((a, b) => a - b)[4];
      console.log(JSON.stringify({ ...provenance, name, size, calls, sha256, samples: samples[i], median }));
    });
  }
}
