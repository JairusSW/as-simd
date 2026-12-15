import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, modules, inputs, results, revision] = process.argv.slice(2);
assert.ok((arch === "arm64" || arch === "x64") && modules && inputs && results && revision);
const orders = ["forward", "reverse"];
const profiles = ["plain", "lane-control", "lane-folded"];
const names = ["canada", "citm_catalog", "twitter", "escapes", "brackets"];
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => readFileSync(join(results, file + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const moduleHash = (engine, profile) => sha256(readFileSync(join(modules, engine, profile + ".wasm")));
function median(values) {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
}
const geo = ([a, b]) => Math.sqrt(a * b);
const wago = orders.map(order => read("wago-" + order));
assert.ok(wago.every(rows => rows.length === names.length * profiles.length));
for (const fixture of names) {
  const bytes = readFileSync(join(inputs, fixture + ".utf16le"));
  const digest = sha256(bytes);
  const size = bytes.length;
  const wagoCalls = Math.ceil(8388608 / size);
  const wagoRates = Object.fromEntries(profiles.map(profile => [profile, wago.map((rows, i) => {
    const sample = rows.filter(row => row.name === fixture && row.profile === profile);
    assert.equal(sample.length, 1);
    const [row] = sample;
    assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
    assert.equal(row.order, orders[i]);
    assert.equal(row.revision, revision);
    assert.equal(row.calls, wagoCalls);
    assert.equal(row.length, size);
    assert.equal(row.inputSha256, digest);
    assert.equal(row.moduleSha256, moduleHash("wago", profile));
    assert.equal(row.medianNS, median(row.samplesNS));
    return size * row.calls * 1e9 / (1048576 * row.medianNS);
  })]));
  function emit(engine, baseline, baseRates, foldRates, ratios) {
    console.log(JSON.stringify({ arch, fixture, engine, baseline, baselineMiBps: geo(baseRates),
      candidateMiBps: geo(foldRates), ratio: geo(ratios), orderRatios: ratios }));
  }
  for (const baseline of profiles.slice(0, 2)) {
    const folded = wagoRates["lane-folded"];
    emit("wago", baseline, wagoRates[baseline], folded, folded.map((rate, i) => rate / wagoRates[baseline][i]));
    for (const engine of ["v8", "jsc"]) {
      const hashes = [moduleHash(engine, baseline), moduleHash(engine, "lane-folded")];
      const calls = Math.max(1, Math.floor(16777216 / size));
      const runs = orders.map((order, i) => {
        const rows = read(`${engine}-${fixture}-${baseline}-${order}`);
        assert.equal(rows.length, 1);
        const [row] = rows;
        assert.equal(row.arch, arch);
        assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
        assert.equal(row.calls, calls);
        assert.equal(row.size, size);
        assert.equal(row.inputSha256, digest);
        assert.deepEqual(row.moduleSha256, i ? hashes.toReversed() : hashes);
        return row.samples.map(([a, b]) => i ? [b, a] : [a, b]);
      });
      const rates = position => runs.map(samples =>
        size * calls * 1000 / (1048576 * median(samples.map(pair => pair[position]))));
      emit(engine, baseline, rates(0), rates(1), runs.map(samples => median(samples.map(([a, b]) => a / b))));
    }
  }
}
