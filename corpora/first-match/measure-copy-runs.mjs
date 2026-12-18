import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostSnapshot } from "../host-snapshot.mjs";

const [dir, inputDir, order] = process.argv.slice(2);
assert.ok(order === "forward" || order === "reverse");
const profiles = process.env.COPY_RUNS_BULK === "tiles" ? ["packed", "bulk", "tiled"] :
  process.env.COPY_RUNS_BULK === "1" ? ["packed", "bulk"] : ["native", "polyfill", "packed"];
if (order === "reverse") profiles.reverse();
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const host = hostSnapshot();
for (const fixture of JSON.parse(readFileSync(join(inputDir, "manifest.json"), "utf8"))) {
  const { name, kernel, units, want, length, sha256 } = fixture;
  const input = readFileSync(join(inputDir, fixture.file));
  assert.equal(input.length, length);
  assert.equal(hash(input), sha256);
  const calls = Math.ceil(8388608 / length);
  const variants = await Promise.all(profiles.map(async profile => {
    const bytes = readFileSync(join(dir, profile + ".wasm"));
    const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    const base = api.__pin(api.__new(length + 16, 1)) + 3;
    new Uint8Array(api.memory.buffer, base, length).set(input);
    const run = () => api[kernel](base, units);
    assert.equal(run(), want);
    const output = new Uint8Array(api.memory.buffer, base + units, units);
    assert.equal(hash(output.subarray(0, want)), hash(input.subarray(0, want)));
    assert.ok(output.subarray(want).every(byte => byte === 0));
    return { profile, run, moduleSha256: hash(bytes), samples: [] };
  }));
  for (let round = -2; round < 9; round++) {
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[(i + round + variants.length) % variants.length];
      const start = performance.now();
      for (let call = 0; call < calls; call++) variant.run();
      if (round >= 0) variant.samples.push(performance.now() - start);
    }
  }
  for (const { profile, moduleSha256, samples } of variants) {
    console.log(JSON.stringify({
      ...host, arch: process.arch, order, name, profile, moduleSha256, inputSha256: sha256, length, calls,
      samples, median: samples.toSorted((a, b) => a - b)[4],
    }));
  }
}
