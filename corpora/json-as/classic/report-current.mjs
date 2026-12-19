import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/json-classic-current";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = (path) => hash(readFileSync(path));
const mean = (values) => Math.exp(values.reduce((sum, x) => sum + Math.log(x), 0) / values.length);
const workloads = JSON.parse(readFileSync(join(root, "upstream/bench/simdjson/workloads.json"))).corpora;
const fixtures = workloads.flatMap(({ name, layouts }) => layouts.map((layout) => ({ name, layout })));
assert.equal(fixtures.length, 16);

function paired(dir, fixture, engine, modules, input) {
  const expectedModules = modules.map((name) => digest(join(root, name)));
  const inputHash = digest(input);
  const read = (order) => readFileSync(join(root, dir, `${fixture}${engine ? `-${engine}` : ""}-${order}.jsonl`), "utf8")
    .trim().split("\n").map(JSON.parse);
  const forward = read("forward"), reverse = read("reverse");
  assert.equal(forward.length, 3);
  assert.equal(reverse.length, 3);
  const ratios = {};
  for (const phase of ["parse", "serialize", "validate"]) {
    const a = forward.find((row) => row.phase === phase);
    const b = reverse.find((row) => row.phase === phase);
    assert.ok(a && b, `${fixture}: missing ${phase}`);
    assert.equal(a.inputSha256, inputHash);
    assert.equal(b.inputSha256, inputHash);
    assert.deepEqual(a.moduleSha256, expectedModules);
    assert.deepEqual(b.moduleSha256, [...expectedModules].reverse());
    assert.equal(a.calls, b.calls);
    assert.equal(a.samples.length, 9);
    assert.equal(b.samples.length, 9);
    const samples = [
      ...a.samples.map(([baseline, candidate]) => baseline / candidate),
      ...b.samples.map(([candidate, baseline]) => baseline / candidate),
    ];
    assert.ok(samples.every((value) => Number.isFinite(value) && value > 0));
    ratios[phase] = mean(samples);
  }
  return ratios;
}

for (const comparison of ["stock", "digits-off"]) {
  for (const engine of comparison === "stock" ? ["v8", "jsc"] : ["v8"]) {
    const values = new Map(["parse", "serialize", "validate"].map((phase) => [phase, []]));
    for (const { name, layout } of fixtures) {
      const fixture = `${name}.${layout}`;
      const input = join(root, "upstream/assembly/__benches__/payloads", `${fixture}.json`);
      const candidate = `models/${name}-classic-${engine}.wasm`;
      const modules = comparison === "stock" ? [`models/${name}-native.wasm`, candidate] :
        [candidate, `no-digits/${name}-classic-v8.wasm`];
      const ratios = paired(comparison === "stock" ? "results" : "digit-results", fixture,
        comparison === "stock" ? engine : "", modules, input);
      for (const [phase, ratio] of Object.entries(ratios)) values.get(phase).push({ fixture, ratio });
    }
    for (const [phase, rows] of values) {
      assert.equal(rows.length, 16);
      console.log(JSON.stringify({ comparison, engine, phase, geometricMean: mean(rows.map((row) => row.ratio)),
        fixtures: rows }));
    }
  }
}
