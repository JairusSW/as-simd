import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, dir, inputDir, results] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const manifest = JSON.parse(readFileSync(join(inputDir, "manifest.json"), "utf8"));
const tiled = process.env.COPY_RUNS_BULK === "tiles";
const bulk = process.env.COPY_RUNS_BULK === "1" || tiled;
const profiles = bulk ? tiled ? ["packed", "bulk", "tiled"] : ["packed", "bulk"] : ["native", "polyfill", "packed"];
const modules = new Map(profiles.map(profile => [profile, hash(readFileSync(join(dir, profile + ".wasm")))]));
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const orders = ["forward", "reverse"];

for (const [runtime, engine] of [["node", "V8"], ["bun", "JavaScriptCore"], ["wago", "Wago"]]) {
  const rows = orders.map(order => readFileSync(join(results, `${runtime}-${order}.jsonl`), "utf8")
    .trim().split("\n").map(JSON.parse));
  for (const items of rows) assert.equal(items.length, manifest.length * profiles.length);
  for (const fixture of manifest) {
    const data = readFileSync(join(inputDir, fixture.file));
    const { name, units, want, length, sha256 } = fixture;
    assert.equal(data.length, length);
    assert.equal(units * 2, length);
    assert.equal(hash(data), sha256);
    const calls = Math.ceil(8388608 / length);
    const values = Object.fromEntries(profiles.map(profile => {
      const rates = rows.map((items, i) => {
        const found = items.filter(row => row.name === name && row.profile === profile);
        assert.equal(found.length, 1);
        const [row] = found;
        assert.equal(row.moduleSha256, modules.get(profile));
        assert.equal(row.order, orders[i]);
        assert.equal(row.arch, runtime === "wago" && arch === "x64" ? "amd64" : arch);
        assert.equal(row.inputSha256, sha256);
        assert.equal(row.length, length);
        assert.equal(row.calls, calls);
        if (runtime === "wago") assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        else assert.equal(row.engine, engine);
        const time = median(row.samplesNS ?? row.samples);
        assert.equal(time, row.medianNS ?? row.median);
        return want * calls * (runtime === "wago" ? 1e9 : 1000) / (1048576 * time);
      });
      return [profile, Math.sqrt(rates[0] * rates[1])];
    }));
    console.log(JSON.stringify({
      arch, engine, name, ...values, ...(bulk ? { versusPacked: values.bulk / values.packed,
        ...(tiled ? { tiledVersusPacked: values.tiled / values.packed } : {}) } :
        { versusPolyfill: values.packed / values.polyfill, versusNative: values.packed / values.native }),
    }));
  }
}
