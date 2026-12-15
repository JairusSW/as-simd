import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const adaptive = process.argv[3] === "--adaptive";
const chains = adaptive || process.argv[3] === "--chains";
const root = process.argv[2] ?? "build/float-formats/fp32-scale";
const arch = chains ? process.argv[4] ?? "x64" : "arm64";
assert.ok(arch === "x64" || arch === "arm64");
const receiptDir = chains ? "results" : "";
const orders = ["forward", "reverse"];
const profiles = adaptive ? ["native-control", "tile8", "probe8", "adaptive8"] :
  chains ? ["native-control", "hand", "tile2", "tile4", "tile8", "control", "word"] :
  ["plain", "hand", "bucket", "probe", "sample"];
const names = chains ? ["audioCalibration", "temporaryAttenuation", "invertedEnvelope", "scientificGain"] :
  ["audioGain", "hdrAttenuation", "normalizePower"];
const comparisons = adaptive ? [...profiles, "adaptive8-plain"] : profiles;
const baselineOf = profile => {
  if (!chains || profile === "word") return "control";
  if (profile === "probe8" || profile === "adaptive8") return "native-control";
  return "plain";
};
const hash = file => createHash("sha256").update(readFileSync(join(root, file))).digest("hex");
const load = file => readFileSync(join(root, receiptDir, file + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const mean = ([a, b]) => Math.sqrt(a * b);
const fixtures = chains ? ["normal", "mixed", "wide"] : ["audio", "sparse", "full"];
if (adaptive) fixtures.push("segments");
for (const fixture of fixtures) {
  const input = hash(fixture + ".bin");
  const sizes = chains ? fixture === "wide" ? [1048576] : [65536, 1048576] : [1024, 65536, 1048576];
  if (adaptive && (fixture === "normal" || fixture === "wide")) sizes.unshift(1024);
  for (const size of sizes) {
    for (const [runtime, engine] of [["node", "v8"], ["bun", "jsc"]]) {
      for (const profile of comparisons) {
        const candidate = profile === "adaptive8-plain" ? "adaptive8" : profile;
        const hashes = [baselineOf(profile), candidate].map(mode => hash(join(engine, mode + ".wasm")));
        const runs = orders.map(order => load(`${chains ? engine : runtime}-${fixture}-${size}-${profile}-${order}`));
        for (const rows of runs) assert.deepEqual(rows.map(row => row.name), names);
        for (const name of names) {
          const rates = runs.map((rows, order) => {
            const row = rows.find(record => record.name === name);
            assert.equal(row.arch, arch);
            assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
            assert.equal(row.inputSha256, input);
            assert.equal(row.length, size);
            assert.equal(row.callsPerRound, 4194304 / size);
            assert.deepEqual(row.moduleSha256, order ? hashes.toReversed() : hashes);
            assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
            return [order, 1 - order].map(i => 4000 / median(row.samples.map(pair => pair[i])));
          });
          const baseline = mean(rates.map(row => row[0]));
          const mibps = mean(rates.map(row => row[1]));
          console.log(JSON.stringify({ fixture, size, engine, name, profile, baseline, mibps, ratio: mibps / baseline }));
        }
      }
    }
    const suite = [chains ? "plain" : "control", ...profiles];
    const runs = orders.map(order => load(`wago-${fixture}-${size}-${order}`));
    for (const rows of runs) assert.equal(rows.length, names.length * suite.length);
    for (const name of names) {
      const rates = new Map();
      for (const profile of suite) {
        const observed = hash(join("wago", profile + ".wasm"));
        const speeds = runs.map((rows, order) => {
          const row = rows.find(record => record.kernel === name && record.name === profile);
          assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
          assert.equal(row.order, orders[order]);
          assert.equal(row.inputSha256, input);
          assert.equal(row.sha256, observed);
          assert.equal(row.size, size);
          assert.equal(row.calls, 4194304 / size);
          assert.equal(row.medianNS, median(row.samplesNS));
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          return 4e9 / row.medianNS;
        });
        rates.set(profile, mean(speeds));
      }
      for (const profile of suite) {
        const mibps = rates.get(profile);
        const baseline = rates.get(baselineOf(profile));
        console.log(JSON.stringify({ fixture, size, engine: "wago", name, profile, baseline, mibps, ratio: mibps / baseline }));
      }
      if (adaptive) {
        const baseline = rates.get("plain"), mibps = rates.get("adaptive8");
        console.log(JSON.stringify({ fixture, size, engine: "wago", name, profile: "adaptive8-plain", baseline, mibps, ratio: mibps / baseline }));
      }
    }
  }
}
