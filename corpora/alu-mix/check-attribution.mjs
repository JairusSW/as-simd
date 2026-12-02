import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const results = "corpora/results/";
const read = file => readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const root = "build/corpora/mix-attribution/";
const rebuilt = read(root + "modules.jsonl");
assert.deepEqual(rebuilt, read(results + "mix-attribution-modules.jsonl"));
assert.equal(new Set(rebuilt.map(r => r.name)).size, 31);
for (const r of rebuilt) for (const mode of ["default", "off"])
  assert.equal(r[mode], digest(root + r.name + "/" + mode + ".wasm"));
const changed = rebuilt.filter(r => r.default !== r.off);
const input = digest("../json-as/assembly/__benches__/payloads/twitter.min.json");
for (const engine of ["node", "bun"]) {
  const medians = [];
  for (const order of ["forward", "reverse"]) {
    const rows = read(results + "hub-mix-attribution-" + engine + "-" + order + ".jsonl");
    assert.deepEqual(rows.map(r => r.name), changed.map(r => r.name));
    medians.push(rows.map((r, i) => {
      const pair = [changed[i].off, changed[i].default];
      assert.deepEqual(r.moduleSha256, order === "reverse" ? pair.reverse() : pair);
      assert.equal(r.arch, "x64");
      assert.equal(r.engine, engine === "node" ? "V8" : "JavaScriptCore");
      assert.equal(r.length, 65536);
      assert.equal(r.callsPerRound, 2048);
      assert.equal(r.inputSha256, input);
      assert.equal(r.samples.length, 9);
      const ratios = r.samples.map(([a,b]) => {
        assert.ok(a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b));
        return a/b;
      }).sort((a,b) => a-b);
      assert.equal(r.median, ratios[4]);
      return r.median;
    }));
  }
  for (const [i,r] of changed.entries())
    console.log(engine, r.name, Math.sqrt(medians[0][i]/medians[1][i]).toFixed(3));
}
