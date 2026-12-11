import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [dir, inputs, order, ...profiles] = process.argv.slice(2);
assert.ok(order === "forward" || order === "reverse");
if (order === "reverse") profiles.reverse();
const host = hostSnapshot();
const manifest = JSON.parse(readFileSync(join(inputs, "manifest.json")));
const limit = Math.max(...manifest.map(f => f.length));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const variants = [];
for (const profile of profiles) {
  const bytes = readFileSync(join(dir, profile + ".wasm"));
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const start = api.__pin(api.__new(limit + 16, 1)) + 3;
  variants.push({ api, profile, start, moduleSha256: hash(bytes) });
}
for (const f of manifest) {
  const bytes = readFileSync(join(inputs, f.file));
  assert.equal(hash(bytes), f.sha256);
  const calls = Math.ceil(8388608 / f.length);
  const invoke = variants.map(({ api, start, profile }) => {
    new Uint8Array(api.memory.buffer, start, bytes.length).set(bytes);
    const run = () => api[f.kernel](start, f.units);
    assert.equal(run(), f.want, `${f.name} ${f.dir} ${profile}`);
    return run;
  });
  const samples = variants.map(() => []);
  for (let round = 0; round < 11; round++) {
    for (let i = 0; i < variants.length; i++) {
      const index = (i + round) % variants.length;
      const start = performance.now();
      for (let k = 0; k < calls; k++) invoke[index]();
      if (round >= 2) samples[index].push(Math.round((performance.now() - start) * 1e6));
    }
  }
  for (const [i, v] of variants.entries()) {
    console.log(JSON.stringify({
      ...host, arch: process.arch, order, name: f.name, dir: f.dir, length: f.length,
      calls, inputSha256: f.sha256, profile: v.profile, moduleSha256: v.moduleSha256,
      samplesNS: samples[i], medianNS: samples[i].toSorted((a, b) => a - b)[4],
    }));
  }
}
