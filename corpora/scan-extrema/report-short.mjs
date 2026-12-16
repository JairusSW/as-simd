import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [results, build] = process.argv.slice(2);
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(build + "/input.bin");
const read = (file) => readFileSync(results + "/" + file + ".jsonl", "utf8").trim().split("\n").map(JSON.parse);
const kernels = ["findControlByte", "findNegativePeak", "findHighCounter"];
const baselines = ["plain", "legacy"];
const median = (values) => {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
};
const samplesRatio = (samples) => median(samples.map(([a, b]) => a / b));
const print = (engine, name, bytes, hit, base, speed) =>
  console.log(`| ${engine} | ${name} | ${bytes} | ${hit} | ${base} | ${speed.toFixed(3)}× |`);

console.log("| Runtime | Kernel | Bytes | Match offset | Baseline | Guarded speedup |");
console.log("| --- | --- | ---: | ---: | --- | ---: |");
for (const engine of ["v8", "jsc"]) for (const base of baselines) {
  const profiles = [base, "guarded"];
  const hashes = profiles.map((name) => hash(`${build}/${engine}/${name}.wasm`));
  const records = read(`probe-${engine}-${base}-guarded`);
  let i = 0;
  for (const name of kernels) for (const bytes of [16, 64, 256, 65536]) {
    for (const found of [0, bytes / 2, bytes]) {
      const record = records[i++];
      assert.deepEqual([record.name, record.bytes, record.found], [name, bytes, found]);
      assert.deepEqual(record.profiles, profiles);
      assert.deepEqual(record.moduleSha256, hashes);
      assert.equal(record.samples.length, 11);
      assert.equal(record.median, samplesRatio(record.samples));
      print(engine, name, bytes, found === bytes ? "miss" : found, base, record.median);
    }
  }
  assert.equal(records.length, i);
}

for (const bytes of [16, 64, 256]) {
  const orders = ["forward", "reverse"];
  const runs = orders.map((order) => read(`short-wago-${bytes}-${order}`));
  for (const rows of runs) assert.equal(rows.length, kernels.length * 4);
  for (const name of kernels) for (const base of baselines) {
    const paired = runs.flatMap((rows, i) => {
      const get = (profile) => {
        const relevant = rows.filter((r) => r.name === profile && r.kernel === name);
        assert.equal(relevant.length, 1);
        const [row] = relevant;
        assert.equal(row.order, orders[i]);
        assert.equal(row.size, bytes);
        assert.equal(row.calls * row.size, 4194304);
        assert.equal(row.bufferPhase, 0);
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.sha256, hash(`${build}/wago/${profile}.wasm`));
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median([...row.samplesNS]));
        return row.samplesNS;
      };
      const baseline = get(base);
      return get("guarded").map((ns, j) => [baseline[j], ns]);
    });
    print("wago", name, bytes, "miss", base, samplesRatio(paired));
  }
}
