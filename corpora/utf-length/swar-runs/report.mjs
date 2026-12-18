import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, inputs, receipts, ...selected] = process.argv.slice(2);
assert.ok(arch === "x64" || arch === "arm64");
const modules = `build/swar-clean-runs/${arch}`;
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const manifest = JSON.parse(readFileSync(join(inputs, "manifest.json"), "utf8"));
const profiles = selected.length ? selected :
  ["plain", "simd", "control", "group4", "group8", "group16", "entry8", "hand"];
const key = (name, dir, profile) => JSON.stringify([name, dir, profile]);

for (const f of manifest) assert.equal(hash(join(inputs, f.file)), f.sha256);

function readOrder(runtime, order) {
  const engine = runtime === "node" ? "v8" : runtime === "bun" ? "jsc" : "wago";
  const root = process.env.SWAR_RUNS_MODULES_DIR ? join(process.env.SWAR_RUNS_MODULES_DIR, engine) : modules;
  const moduleHashes = new Map(profiles.map(profile => [profile, hash(join(root, profile + ".wasm"))]));
  const file = join(receipts, `${arch}-clean-words-${runtime}-${order}.jsonl`);
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const results = new Map(rows.map(row => [key(row.name, row.dir, row.profile), row]));
  assert.equal(rows.length, manifest.length * profiles.length, file);
  assert.equal(rows.length, results.size, file);
  for (const f of manifest) {
    for (const profile of profiles) {
      const row = results.get(key(f.name, f.dir, profile));
      assert.ok(row, `${file}: ${f.name} ${f.dir} ${profile}`);
      assert.equal(row.order, order);
      assert.equal(row.length, f.length);
      assert.equal(row.calls, Math.ceil(8388608 / f.length));
      assert.equal(row.inputSha256, f.sha256);
      assert.equal(row.moduleSha256, moduleHashes.get(profile));
      assert.equal(row.arch, arch === "x64" && runtime === "wago" ? "amd64" : arch);
      if (runtime === "wago") {
        assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      } else {
        assert.equal(row.engine, runtime === "node" ? "V8" : "JavaScriptCore");
      }
      assert.equal(row.samplesNS.length, 9);
      assert.ok(row.samplesNS.every(sample => Number.isSafeInteger(sample) && sample > 0));
      assert.equal(row.medianNS, row.samplesNS.toSorted((a, b) => a - b)[4]);
    }
  }
  return results;
}

for (const runtime of ["node", "bun", "wago"]) {
  const forward = readOrder(runtime, "forward");
  const reverse = readOrder(runtime, "reverse");
  for (const f of manifest) {
    const work = f.work ?? f.length;
    assert.ok(Number.isSafeInteger(work) && work > 0 && work <= f.length);
    const mibPerSecond = Object.fromEntries(profiles.map(profile => {
      const id = key(f.name, f.dir, profile);
      const a = forward.get(id);
      const b = reverse.get(id);
      return [profile, work * a.calls * 1e9 / (1048576 * Math.sqrt(a.medianNS * b.medianNS))];
    }));
    console.log(JSON.stringify({ arch, runtime, name: f.name, dir: f.dir, mibPerSecond }));
  }
}
