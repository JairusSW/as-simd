import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const results = "corpora/results/";
const printThroughput = process.argv.includes("--mibps");
const read = file => readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const median = samples => samples.toSorted((a, b) => a - b)[4];
const root = "build/corpora/mix-attribution/";
const rebuilt = read(root + "modules.jsonl");
assert.deepEqual(rebuilt, read(results + "mix-attribution-modules.jsonl"));
assert.equal(new Set(rebuilt.map(r => r.name)).size, 31);
for (const r of rebuilt) for (const mode of ["default", "off"])
  assert.equal(r[mode], digest(root + r.name + "/" + mode + ".wasm"));
const changed = rebuilt.filter(r => r.default !== r.off);
const input = digest("../json-as/assembly/__benches__/payloads/twitter.min.json");
for (const [series, arch, modes] of [
  ["hub-mix-attribution", "x64", ["off", "default"]],
  ["arm64-mix-attribution", "arm64", ["arm-off", "arm-mixed"]],
  ["hub-gp-attribution", "x64", ["arm-mixed", "arm-gp"]],
  ["arm64-gp-attribution", "arm64", ["arm-mixed", "arm-gp"]],
]) for (const engine of ["node", "bun"]) {
  const medians = [];
  for (const order of ["forward", "reverse"]) {
    const rows = read(results + series + "-" + engine + "-" + order + ".jsonl");
    assert.deepEqual(rows.map(r => r.name), changed.map(r => r.name));
    medians.push(rows.map((r, i) => {
      const pair = modes.map(mode => digest(root + changed[i].name + "/" + mode + ".wasm"));
      assert.deepEqual(r.moduleSha256, order === "reverse" ? pair.reverse() : pair);
      assert.equal(r.arch, arch);
      assert.equal(r.engine, engine === "node" ? "V8" : "JavaScriptCore");
      assert.equal(r.length, 65536);
      assert.equal(r.callsPerRound, 2048);
      assert.equal(r.inputSha256, input);
      assert.equal(r.samples.length, 9);
      const ratios = r.samples.map(([a,b]) => {
        assert.ok(a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b));
        return a/b;
      });
      assert.equal(r.median, median(ratios));
      return { ratio: r.median, bytes: r.length * r.callsPerRound,
        times: [0, 1].map(i => median(r.samples.map(sample => sample[i]))) };
    }));
  }
  for (const [i, r] of changed.entries()) {
    const [forward, reverse] = medians.map(rows => rows[i]);
    const ratio = Math.sqrt(forward.ratio / reverse.ratio).toFixed(3);
    const mibps = printThroughput ? [0, 1].map(j =>
      (forward.bytes * 1000 / (1048576 * Math.sqrt(forward.times[j] * reverse.times[1 - j]))).toFixed(0)) : [];
    console.log(series, engine, r.name, ratio, ...mibps);
  }
}
