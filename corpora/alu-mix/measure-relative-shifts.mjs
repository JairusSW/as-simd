import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const paths = process.argv.slice(2);
assert.equal(paths.length, 2, "pass two Wasm modules in measurement order");
const modules = [];
for (const path of paths) {
  const bytes = readFileSync(path);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  modules.push({ api, hash: hash(bytes) });
}
const host = hostSnapshot();
for (const size of [65536, 1048576]) {
  const blocks = size >>> 4;
  const callsPerRound = Math.ceil(32 * 1048576 / size);
  const calls = modules.map(({ api }) => {
    const src = api.__pin(api.__new(size * 2, 1));
    const dst = src + size;
    const input = new Uint8Array(api.memory.buffer, src, size);
    for (let i = 0; i < size; i++) input[i] = (i * 29 + (i >>> 8) * 17) & 255;
    return () => api.relativeHash(dst, src, src, 19, blocks);
  });
  const samples = [];
  for (let round = -2; round < 9; round++) {
    const times = [];
    for (const index of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let i = 0; i < callsPerRound; i++) calls[index]();
      times[index] = performance.now() - start;
    }
    if (round >= 0) samples.push(times);
  }
  console.log(JSON.stringify({ ...host, sourceSha256: hash(readFileSync("corpora/alu-mix/relative-shifts.ts")),
    moduleSha256: modules.map((module) => module.hash), size, callsPerRound,
    median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4], samples }));
}
