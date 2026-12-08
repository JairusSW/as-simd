import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fixtures } from "./inputs.mjs";

const [dir, inputDir, receipts = "corpora/results"] = process.argv.slice(2);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const input = new Map(fixtures(inputDir));
const read = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (samples) => [...samples].sort((a, b) => a - b)[4];
const profiles = {
  spike: ["plain", "current", "hand2", "hand4", "mixed4"],
  auto: ["plain", "current", "hand2", "auto2", "auto4", "auto2-no-retry"],
  cursor: ["plain", "current", "hand2", "auto2", "auto4", "offset2", "offset4"],
  final: ["plain", "current", "hand2", "hand4", "auto2", "auto4", "offset4"],
};
for (const file of readdirSync(receipts)) {
  const match = /^(hub|arm64)-utf-validator-(spike|auto|cursor|final|retry|public)-(node|bun|wago)-forward\.jsonl$/.exec(file);
  if (!match) continue;
  const [, host, suite, engine] = match;
  const candidate = read(file);
  const reverse = read(file.replace("-forward", "-reverse"));
  const wago = engine === "wago";
  let schedules = profiles[suite];
  if (suite === "retry") {
    const stems = wago ? ["offset4"] : host === "arm64" ? ["auto4"] : ["auto2", "auto4"];
    schedules = ["plain", "current", ...stems.flatMap(stem => [stem, stem + "-4096", stem + "-adaptive"])];
  }
  if (suite === "public") {
    const arch = host === "hub" ? "x64" : "arm64";
    const hint = wago ? "wago" : engine === "node" ? "v8" : "jsc";
    schedules = ["public-plain", `public-${arch}-${hint}`];
  }
  const expected = [...input.keys()].flatMap(name => schedules.map(profile => name + "/" + profile));
  for (const batch of [candidate, reverse])
    assert.deepEqual(batch.map(row => row.name + "/" + row.profile).sort(), [...expected].sort());
  for (const a of candidate) {
    const r = reverse.find(x => x.name === a.name && x.profile === a.profile);
    const fixture = input.get(a.name);
    const wasmHash = hash(readFileSync(join(dir, a.profile + ".wasm")));
    const durations = [];
    for (const [row, order] of [[a, "forward"], [r, "reverse"]]) {
      assert.equal(row.order, order);
      assert.equal(row.arch, host === "hub" ? (wago ? "amd64" : "x64") : "arm64");
      assert.equal(row.inputSha256, hash(fixture));
      assert.equal(row.moduleSha256, wasmHash);
      assert.equal(row.length, fixture.length);
      assert.equal(row.calls, Math.ceil(33554432 / fixture.length));
      if (wago) {
        assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      } else {
        assert.equal(row.engine, engine === "node" ? "V8" : "JavaScriptCore");
      }
      const samples = row.samplesNS ?? row.samples;
      assert.equal(samples.length, 9);
      assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
      const duration = row.medianNS ?? row.median;
      assert.equal(duration, median(samples));
      durations.push(duration);
    }
    const rate = (a.length * a.calls * (wago ? 1e9 : 1000)) /
      (1048576 * Math.sqrt(durations[0] * durations[1]));
    console.log(JSON.stringify({ host, suite, engine, name: a.name, profile: a.profile, rate }));
  }
}
