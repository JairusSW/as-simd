import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";

const [root, inputPath, order = "forward"] = process.argv.slice(2);
assert.ok(order === "forward" || order === "reverse");
const digest = buffer => createHash("sha256").update(buffer).digest("hex");
const source = readFileSync(inputPath);
const host = hostSnapshot();
const input = Buffer.alloc(1048576);
for (let i = 0; i < input.length; i += source.length) input.set(source.subarray(0, input.length - i), i);
const profiles = process.env.AS_SIMD_COMPARE_PROFILES?.split(" ") ?? ["plain", "control", "hand", "simd", "mixed"];
const hitMask = process.env.AS_SIMD_COMPARE_HIT === "high-bit" ? 128 : 1;
const variants = [];
for (const name of profiles) {
  const bytes = readFileSync(root + "/" + name + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const start = api.memory.grow(33) * 65536;
  variants.push({ name, api, memory: new Uint8Array(api.memory.buffer), a: start + 1,
    b: start + 1048597, sha256: digest(bytes) });
}
const kernels = [["commonPrefix", 1], ["commonUtf16", 2], ["unchangedRecords", 16]];
for (const bytes of [64, 65536, 1048576]) {
  for (const hit of [0, bytes >> 1, -1]) {
    for (const { memory, a, b } of variants) {
      memory.set(input.subarray(0, bytes), a);
      memory.set(input.subarray(0, bytes), b);
      if (hit >= 0) memory[b + hit] ^= hitMask;
    }
    const scanned = hit < 0 ? bytes : (hit & ~15) + 16;
    const calls = Math.min(32768, Math.ceil(8388608 / scanned));
    for (const [kernel, lane] of kernels) {
      const want = hit < 0 ? bytes : hit - hit % lane;
      const runs = variants.map(({ api, a, b }) => () => api[kernel](0, a, b, bytes));
      for (const run of runs) assert.equal(run(), want);
      const samples = variants.map(() => []);
      for (let round = -3; round < 9; ++round) {
        const permutation = variants.map((_, i) => (i + round + variants.length) % variants.length);
        if (order === "reverse") permutation.reverse();
        for (const i of permutation) {
          const start = performance.now();
          let sum = 0;
          const run = runs[i];
          for (let j = 0; j < calls; ++j) sum += run();
          const ns = (performance.now() - start) * 1000000;
          assert.equal(sum, calls * want);
          if (round >= 0) samples[i].push(ns);
        }
      }
      console.log(JSON.stringify({ ...host, inputSha256: digest(source), order, kernel, bytes, hit, hitMask, calls, scanned,
        profiles: variants.map(({ name, sha256 }, i) => ({ name, sha256, samplesNS: samples[i] })) }));
    }
  }
}
