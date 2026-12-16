import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [dir, candidate = "any", baseline = "plain"] = process.argv.slice(2);
const profiles = [baseline, candidate];
const variants = await Promise.all(profiles.map(async (name) => {
  const wasm = readFileSync(dir + "/" + name + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const start = api.memory.grow(2) * 65536 + 1;
  return {
    api, start, data: new Uint8Array(api.memory.buffer),
    fingerprint: createHash("sha256").update(wasm).digest("hex"),
  };
}));
for (const [name, unit, hit] of [
  ["findControlByte", 1, 31], ["findNegativePeak", 2, -30000], ["findHighCounter", 4, 0xa0000001],
]) {
  for (const bytes of [16, 64, 256, 65536]) {
    for (const found of new Set([0, Math.floor(bytes / (unit * 2)) * unit, bytes])) {
      for (const { api, start, data } of variants) {
        data.fill(77, start, start + bytes);
        if (found !== bytes)
          new DataView(data.buffer)["setUint" + unit * 8](start + found, hit, true);
        assert.equal(api[name](0, start, 0, bytes / 16), found);
      }
      const scanned = Math.min(bytes, (found & ~15) + 16);
      const calls = Math.min(65536, Math.max(256, Math.ceil(4194304 / scanned)));
      const samples = [];
      for (let round = -7; round < 11; round++) {
        const times = [];
        for (const i of round % 2 ? [1, 0] : [0, 1]) {
          const { api, start } = variants[i];
          const kernel = api[name];
          let checksum = 0;
          const before = performance.now();
          for (let n = 0; n < calls; n++) checksum += kernel(0, start, 0, bytes / 16);
          times[i] = performance.now() - before;
          assert.equal(checksum, found * calls);
        }
        if (round >= 0) samples.push(times);
      }
      const median = samples.map(([a, b]) => a / b).sort((a, b) => a - b)[5];
      console.log(JSON.stringify({
        name, bytes, found, calls, profiles, arch: process.arch,
        runtime: process.versions.bun ?? process.version,
        moduleSha256: variants.map((v) => v.fingerprint), median, samples,
      }));
    }
  }
}
