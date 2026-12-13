import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [arch, input, results = `build/ordered-streams/results/${arch}`] = process.argv.slice(2);
const preset = process.argv[5] === "--preset";
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = hash(input);
const profiles = ["plain", "ordered4", "ordered8", "ordered16"];
const orders = ["forward", "reverse"];
const read = (prefix, order, size) =>
  readFileSync(`${results}/${prefix}-${order}-${size}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const rate = (scale, [a, b]) => 4 * scale / Math.sqrt(a * b);

function reportJavaScript(engine, size, hashes, base, candidate, prefix, count) {
  const runs = orders.map(order => read(prefix, order, size));
  assert.ok(runs.every(run => run.length === count));
  for (const { name: kernel } of runs[0]) {
    const times = runs.map((rows, i) => {
      const [row, ...duplicates] = rows.filter(r => r.name === kernel);
      assert.equal(duplicates.length, 0);
      assert.equal(row.arch, arch);
      assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
      assert.equal(row.length, size);
      assert.equal(row.callsPerRound, 4194304 / size);
      assert.equal(row.inputSha256, inputHash);
      assert.deepEqual(row.bufferPhases, [0, 0]);
      const matched = [hashes.get(base), hashes.get(candidate)];
      assert.deepEqual(row.moduleSha256, i ? matched.reverse() : matched);
      assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
      return [i, 1 - i].map(column => median(row.samples.map(sample => sample[column])));
    });
    const rates = Object.fromEntries([base, candidate].map((name, i) =>
      [name, rate(1000, times.map(columns => columns[i]))]));
    console.log(JSON.stringify({ arch, engine, size, kernel, rates }));
  }
}

if (preset) {
  const hashes = new Map(["plain", "hand", "control", "auto"].map(profile =>
    [profile, hash(`build/ordered-streams/${arch}/preset/${profile}.wasm`)]));
  for (const size of [65536, 1048576]) {
    for (const baseline of ["plain", "hand", "control"])
      reportJavaScript("jsc", size, hashes, baseline, "auto", baseline, 24);
  }
  process.exit(0);
}

for (const engine of ["v8", "jsc", "wago"]) {
  const hashes = new Map(["control", ...profiles].map(profile =>
    [profile, hash(`build/ordered-streams/${arch}/${engine}/${profile}.wasm`)]));
  for (const size of [65536, 1048576]) {
    const calls = 4194304 / size;
    if (engine === "wago") {
      const runs = orders.map(order => read(engine, order, size));
      assert.ok(runs.every(run => run.length === 13 * hashes.size));
      const kernels = new Set(runs[0].map(row => row.kernel));
      assert.equal(kernels.size, 13);
      for (const kernel of kernels) {
        const rates = Object.fromEntries([...hashes].map(([profile, digest]) =>
          [profile, rate(1e9, runs.map((rows, i) => {
            const [row, ...duplicates] = rows.filter(r => r.kernel === kernel && r.name === profile);
            assert.equal(duplicates.length, 0);
            assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
            assert.equal(row.order, orders[i]);
            assert.equal(row.size, size);
            assert.equal(row.calls, calls);
            assert.equal(row.sha256, digest);
            assert.equal(row.inputSha256, inputHash);
            assert.equal(row.bufferPhase, 0);
            assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
            assert.equal(row.medianNS, median(row.samplesNS));
            return row.medianNS;
          }))]));
        console.log(JSON.stringify({ arch, engine, size, kernel, rates }));
      }
      continue;
    }
    for (const profile of profiles)
      reportJavaScript(engine, size, hashes, "control", profile, `${engine}-${profile}`, 13);
  }
}
