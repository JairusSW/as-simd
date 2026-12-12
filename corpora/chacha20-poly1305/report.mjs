import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { profiles, sizes } from "./profiles.mjs";

const [arch, results, wagoRevision, suite = "manual"] = process.argv.slice(2);
const root = join("build/chacha20-poly1305", suite === "manual" ? arch : suite + "-" + arch);
const names = profiles(suite);
const lengths = sizes(suite);
const operations = ["seal", "open"];
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const key = (size, operation, profile) => `${size}/${operation}/${profile}`;

for (const engine of ["v8", "jsc", "wago"]) {
  const wasm = new Map(names.map(profile => [profile, sha256(readFileSync(join(root, engine, profile + ".wasm")))]));
  const engineName = { v8: "V8", jsc: "JavaScriptCore" }[engine];
  const paired = ["forward", "reverse"].map(order => {
    const file = join(results, `${engine}-${order}.jsonl`);
    const bytes = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + ".gz"));
    const found = new Map();
    for (const line of bytes.toString().trim().split("\n")) {
      const row = JSON.parse(line);
      assert.equal(row.order, order);
      assert.equal(row.arch, arch === "x64" && engine === "wago" ? "amd64" : arch);
      if (engine === "wago") assert.equal(row.wagoRevision, wagoRevision);
      else assert.equal(row.engine, engineName);
      assert.ok(lengths.includes(row.size) && operations.includes(row.operation) && wasm.has(row.profile));
      assert.equal(row.sha256, wasm.get(row.profile));
      assert.equal(row.calls, Math.ceil(2097152 / row.size));
      const samples = row.samplesNS ?? row.samples;
      assert.equal(samples.length, 9);
      assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
      const median = samples.toSorted((a, b) => a - b)[4];
      assert.equal(median, row.medianNS ?? row.median);
      const name = key(row.size, row.operation, row.profile);
      assert.ok(!found.has(name));
      found.set(name, row.size * row.calls / 1048576 * (engine === "wago" ? 1e9 : 1e3) / median);
    }
    assert.equal(found.size, lengths.length * operations.length * names.length);
    return found;
  });
  for (const size of lengths) for (const operation of operations) for (const profile of names) {
    const name = key(size, operation, profile);
    const rate = Math.sqrt(paired[0].get(name) * paired[1].get(name));
    console.log(JSON.stringify({ arch, engine, size, operation, profile, rate }));
  }
}
