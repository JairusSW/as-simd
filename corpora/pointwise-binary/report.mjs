import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const root = "build/pointwise-binary";
const sha256 = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = sha256("build/twitter.min.json");
const names = JSON.parse(readFileSync(`${root}/changed.json`, "utf8")).map(row => row.name);
assert.equal(names.length, 26);
const read = path => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
const suites = [
  { name: "arm64-portable", dir: `${root}/results`, jsNames: { v8: "node", jsc: "bun" },
    js: () => [`${root}/control.wasm`, `${root}/word.wasm`],
    wago: { plain: `${root}/plain.wasm`, control: `${root}/control.wasm`, word: `${root}/word.wasm` } },
  { name: "x64-portable", dir: `${root}/ryzen/results`, jsNames: { v8: "v8", jsc: "jsc" },
    js: () => [`${root}/control.wasm`, `${root}/word.wasm`],
    wago: { plain: `${root}/plain.wasm`, control: `${root}/control.wasm`, word: `${root}/word.wasm` } },
  { name: "arm64-speed", dir: `${root}/results-arm-tuned`, jsNames: { v8: "v8", jsc: "jsc" },
    js: engine => [`${root}/targets/arm64-${engine}-control.wasm`, `${root}/targets/arm64-${engine}-word.wasm`],
    wago: { plain: `${root}/plain.wasm`, control: `${root}/targets/arm64-wago-control.wasm`,
      word: `${root}/targets/arm64-wago-word.wasm` } },
  { name: "x64-speed", dir: `${root}/results-x64-tuned`, jsNames: { v8: "v8", jsc: "jsc" },
    js: engine => [`${root}/targets/x64-${engine}-control.wasm`, `${root}/targets/x64-${engine}-auto.wasm`],
    wago: { plain: `${root}/plain.wasm`, control: `${root}/targets/x64-wago-control.wasm`,
      word: `${root}/targets/x64-wago-auto.wasm` } },
];
const summaries = [];
for (const suite of suites) {
  const engines = {};
  for (const engine of ["v8", "jsc"]) {
    const forward = read(`${suite.dir}/${suite.jsNames[engine]}-forward.jsonl`);
    const reverse = read(`${suite.dir}/${suite.jsNames[engine]}-reverse.jsonl`);
    assert.equal(forward.length, names.length);
    assert.equal(reverse.length, names.length);
    const hashes = suite.js(engine).map(sha256);
    engines[engine] = Object.fromEntries(names.map((name, i) => {
      const a = forward[i], b = reverse[i];
      for (const row of [a, b]) {
        assert.equal(row.name, name);
        assert.equal(row.length, 1048576);
        assert.equal(row.inputSha256, inputSha256);
        assert.equal(row.samples.length, 9);
      }
      assert.deepEqual(a.moduleSha256, hashes);
      assert.deepEqual(b.moduleSha256, [...hashes].reverse());
      return [name, Math.sqrt(a.median / b.median)];
    }));
  }
  const forward = read(`${suite.dir}/wago-forward.jsonl`);
  const reverse = read(`${suite.dir}/wago-reverse.jsonl`);
  assert.equal(forward.length, names.length * 3);
  assert.equal(reverse.length, forward.length);
  const index = rows => new Map(rows.map(row => [`${row.kernel}:${row.name}`, row]));
  const a = index(forward), b = index(reverse);
  assert.equal(a.size, forward.length);
  assert.equal(b.size, reverse.length);
  engines.wago = Object.fromEntries(names.map(name => {
    const rows = ["plain", "control", "word"].flatMap(profile => [a.get(`${name}:${profile}`), b.get(`${name}:${profile}`)]);
    for (const row of rows) {
      assert.ok(row);
      assert.equal(row.size, 1048576);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.sha256, sha256(suite.wago[row.name]));
      assert.equal(row.samplesNS.length, 9);
    }
    return [name, Math.sqrt(a.get(`${name}:control`).medianNS / a.get(`${name}:word`).medianNS *
      b.get(`${name}:control`).medianNS / b.get(`${name}:word`).medianNS)];
  }));
  summaries.push({ name: suite.name, engines });
}
const cohort = {};
for (const engine of ["v8", "jsc"]) {
  const dir = "build/cohort-pointwise/arm64/paired";
  const forward = read(`${dir}/${engine}-forward.jsonl`);
  const reverse = read(`${dir}/${engine}-reverse.jsonl`);
  assert.equal(forward.length, 24);
  assert.equal(reverse.length, 24);
  const hashes = [sha256(`build/cohort-pointwise/arm64/control-${engine}.wasm`),
    sha256(`build/cohort-pointwise/arm64/swar-${engine}.wasm`)];
  const ratios = {};
  for (let i = 0; i < forward.length; i++) {
    const a = forward[i], b = reverse[i];
    assert.equal(a.name, b.name);
    for (const row of [a, b]) {
      assert.equal(row.length, 1048576);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.samples.length, 9);
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(b.moduleSha256, [...hashes].reverse());
    ratios[a.name] = Math.sqrt(a.median / b.median);
  }
  const values = Object.values(ratios);
  cohort[engine] = { ratios,
    geometric: Math.exp(values.reduce((sum, ratio) => sum + Math.log(ratio), 0) / values.length) };
}
writeFileSync(`${root}/summary.json`, JSON.stringify({ inputSha256, names, suites: summaries, cohort }, null, 2) + "\n");
console.log("| Profile | Runtime | XOR | Average u16 | Average u8 trial | Selected four | All 26 candidate |");
console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
for (const { name, engines } of summaries) for (const [engine, ratios] of Object.entries(engines)) {
  const all = Math.exp(names.reduce((sum, kernel) => sum + Math.log(ratios[kernel]), 0) / names.length);
  const selected = ["xor", "avgr_u16", "sub_i16", "andnot"];
  const selectedMean = Math.exp(selected.reduce((sum, kernel) => sum + Math.log(ratios[kernel]), 0) / selected.length);
  console.log(`| ${name} | ${engine} | ${ratios.xor.toFixed(3)}× | ${ratios.avgr_u16.toFixed(3)}× | ` +
    `${ratios.avgr_u8.toFixed(3)}× | ${selectedMean.toFixed(3)}× | ${all.toFixed(3)}× |`);
}
for (const [engine, { ratios, geometric }] of Object.entries(cohort))
  console.log(`ARM64 ${engine} 24-program mean ${geometric.toFixed(3)}×; ` +
    ["pcmResidual", "bitmapDifference", "raidParity"].map(name => `${name} ${ratios[name].toFixed(3)}×`).join(", "));
