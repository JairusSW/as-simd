import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const arch = process.argv[2];
const root = process.argv[3] ?? `build/word-cost-sweep/${arch}`;
assert.ok(arch === "arm64" || arch === "x64");
const maps = JSON.parse(readFileSync(`${root}/maps.json`, "utf8"));
const costs = new Map(maps.map(({ name, cost }) => [name, cost]));
assert.equal(costs.size, maps.length);
const read = (baseline, engine, order) =>
  readFileSync(`${root}/results/${baseline}-${engine}-${order}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
const groups = [
  ["5", cost => cost === 5],
  ["7–11", cost => cost >= 7 && cost <= 11],
  ["13–23", cost => cost >= 13],
];
console.log("| Target | Runtime | Baseline | Cost | Maps | Geometric gain | Lowest gain |");
console.log("| --- | --- | --- | ---: | ---: | ---: | ---: |");
for (const engine of ["v8", "jsc"]) {
  for (const baseline of ["control", "plain"]) {
    const forward = read(baseline, engine, "forward");
    const reverse = read(baseline, engine, "reverse");
    assert.equal(forward.length, maps.length);
    assert.equal(reverse.length, maps.length);
    const ratios = forward.map((row, i) => {
      const flipped = reverse[i];
      assert.equal(row.name, maps[i].name);
      assert.equal(flipped.name, row.name);
      assert.equal(row.length, 1048576);
      assert.equal(flipped.length, row.length);
      assert.equal(row.samples.length, 9);
      assert.equal(flipped.samples.length, 9);
      assert.deepEqual(row.moduleSha256, [...flipped.moduleSha256].reverse());
      const ratio = Math.sqrt(row.median / flipped.median);
      assert.ok(Number.isFinite(ratio) && ratio > 0);
      return { cost: costs.get(row.name), ratio };
    });
    for (const [label, select] of groups) {
      const values = ratios.filter(row => select(row.cost)).map(row => row.ratio);
      if (!values.length) continue;
      const geometric = Math.exp(values.reduce((sum, ratio) => sum + Math.log(ratio), 0) / values.length);
      console.log(`| ${arch} | ${engine} | ${baseline} | ${label} | ${values.length} | ${geometric.toFixed(3)}× | ${Math.min(...values).toFixed(3)}× |`);
    }
  }
}

const wago = order => readFileSync(`${root}/wago-results/${order}.jsonl`, "utf8")
  .trim().split("\n").map(JSON.parse);
const forward = wago("forward"), reverse = wago("reverse");
assert.equal(forward.length, maps.length * 3);
assert.equal(reverse.length, forward.length);
const index = rows => new Map(rows.map(row => [`${row.kernel}:${row.name}`, row]));
const first = index(forward), second = index(reverse);
for (const baseline of ["control", "plain"]) {
  const ratios = maps.map(({ name, cost }) => {
    const a = first.get(`${name}:${baseline}`), b = second.get(`${name}:${baseline}`);
    const x = first.get(`${name}:trial`), y = second.get(`${name}:trial`);
    assert.ok(a && b && x && y);
    assert.equal(a.size, 1048576);
    assert.equal(b.size, a.size);
    assert.equal(x.size, a.size);
    assert.equal(y.size, a.size);
    assert.equal(a.sha256, b.sha256);
    assert.equal(x.sha256, y.sha256);
    for (const row of [a, b, x, y]) assert.equal(row.samplesNS.length, 9);
    const ratio = Math.sqrt(a.medianNS / x.medianNS * b.medianNS / y.medianNS);
    assert.ok(Number.isFinite(ratio) && ratio > 0);
    return { cost, ratio };
  });
  for (const [label, select] of groups) {
    const values = ratios.filter(row => select(row.cost)).map(row => row.ratio);
    if (!values.length) continue;
    const geometric = Math.exp(values.reduce((sum, ratio) => sum + Math.log(ratio), 0) / values.length);
    console.log(`| ${arch} | wago | ${baseline} | ${label} | ${values.length} | ${geometric.toFixed(3)}× | ${Math.min(...values).toFixed(3)}× |`);
  }
}
