import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/float-formats/fp32-scale";
const orders = ["forward", "reverse"];
const profiles = ["plain", "hand", "bucket", "probe", "sample"];
const names = ["audioGain", "hdrAttenuation", "normalizePower"];
const hash = file => createHash("sha256").update(readFileSync(join(root, file))).digest("hex");
const load = file => readFileSync(join(root, file + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const mean = ([a, b]) => Math.sqrt(a * b);
for (const fixture of ["audio", "sparse", "full"]) {
  const input = hash(fixture + ".bin");
  for (const size of [1024, 65536, 1048576]) {
    for (const [runtime, engine] of [["node", "v8"], ["bun", "jsc"]]) {
      for (const profile of profiles) {
        const hashes = ["control", profile].map(mode => hash(join(engine, mode + ".wasm")));
        const runs = orders.map(order => load(`${runtime}-${fixture}-${size}-${profile}-${order}`));
        for (const rows of runs) assert.deepEqual(rows.map(row => row.name), names);
        for (const name of names) {
          const rates = runs.map((rows, order) => {
            const row = rows.find(record => record.name === name);
            assert.equal(row.arch, "arm64");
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
    const suite = ["control", ...profiles];
    const runs = orders.map(order => load(`wago-${fixture}-${size}-${order}`));
    for (const rows of runs) assert.equal(rows.length, names.length * suite.length);
    for (const name of names) {
      let baseline;
      for (const profile of suite) {
        const observed = hash(join("wago", profile + ".wasm"));
        const speeds = runs.map((rows, order) => {
          const row = rows.find(record => record.kernel === name && record.name === profile);
          assert.equal(row.arch, "arm64");
          assert.equal(row.order, orders[order]);
          assert.equal(row.inputSha256, input);
          assert.equal(row.sha256, observed);
          assert.equal(row.size, size);
          assert.equal(row.calls, 4194304 / size);
          assert.equal(row.medianNS, median(row.samplesNS));
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          return 4e9 / row.medianNS;
        });
        const mibps = mean(speeds);
        if (profile === "control") baseline = mibps;
        console.log(JSON.stringify({ fixture, size, engine: "wago", name, profile, baseline, mibps, ratio: mibps / baseline }));
      }
    }
  }
}
