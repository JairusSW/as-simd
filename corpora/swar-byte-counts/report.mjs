import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [input, folder] = process.argv.slice(2);
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const digest = hash(input);
const read = file => readFileSync(join(folder, file), "utf8").trim().split("\n").map(JSON.parse);
const median = values => {
  assert.equal(values.length, 9);
  return values.toSorted((a, b) => a - b)[4];
};
const variants = ["plain", "hand", "control", "prior", "value", "auto"];
let pairs = 0;
for (const file of readdirSync(folder)) {
  const match = /^(x64|arm64)-(swar-byte-counts(?:-packed|-factored(?:-production)?|-interval-(?:xor|wrap))?)-(?:(node|bun)-(plain|hand|control|prior|value)|(wago))-forward-(\d+)\.jsonl$/.exec(file);
  if (!match) continue;
  pairs++;
  const [, arch, suite, engine, baseline, wago, size] = match;
  const length = Number(size);
  const calls = 4194304 / length;
  const files = [file, file.replace("-forward-", "-reverse-")];
  const [forward, reverse] = files.map(read);
  const runtime = wago ? "wago" : engine === "node" ? "v8" : "jsc";
  const production = suite.endsWith("-production") || suite.includes("-interval-");
  const moduleDir = `build/${suite}/${arch}${production ? "/" + runtime : ""}`;
  const moduleHash = variant => hash(join(moduleDir, variant + ".wasm"));
  const rate = (a, b, units) => length * calls * units / (1048576 * Math.sqrt(a * b));
  assert.equal(forward.length, 24 * (wago ? variants.length : 1));
  assert.equal(forward.length, reverse.length);
  for (const a of forward) {
    if (wago) {
      const b = reverse.find(r => r.kernel === a.kernel && r.name === a.name);
      for (const [r, order] of [[a, "forward"], [b, "reverse"]]) {
        assert.ok(variants.includes(r.name));
        assert.equal(r.arch, arch === "x64" ? "amd64" : "arm64");
        assert.equal(r.order, order);
        assert.equal(r.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(r.size, length);
        assert.equal(r.calls, calls);
        assert.equal(r.inputSha256, digest);
        assert.equal(r.sha256, moduleHash(r.name));
        assert.equal(r.medianNS, median(r.samplesNS));
      }
      console.log(JSON.stringify({ arch, engine: wago, kernel: a.kernel, length,
        variant: a.name, rate: rate(a.medianNS, b.medianNS, 1e9) }));
    } else {
      const b = reverse.find(r => r.name === a.name);
      for (const r of [a, b]) {
        assert.equal(r.engine, engine === "node" ? "V8" : "JavaScriptCore");
        assert.equal(r.arch, arch);
        assert.equal(r.length, length);
        assert.equal(r.callsPerRound, calls);
        assert.equal(r.inputSha256, digest);
        assert.equal(r.median, median(r.samples.map(([first, second]) => first / second)));
      }
      const hashes = [moduleHash(baseline), moduleHash("auto")];
      assert.deepEqual(a.moduleSha256, hashes);
      assert.deepEqual(b.moduleSha256, [...hashes].reverse());
      const rates = [0, 1].map(i => rate(median(a.samples.map(t => t[i])), median(b.samples.map(t => t[1 - i])), 1000));
      console.log(JSON.stringify({ arch, engine: engine === "node" ? "v8" : "jsc", kernel: a.name,
        length, variant: baseline, baseline: rates[0], rate: rates[1], speedup: Math.sqrt(a.median / b.median) }));
    }
  }
}
assert.ok(pairs, "No byte count timing pairs found");
