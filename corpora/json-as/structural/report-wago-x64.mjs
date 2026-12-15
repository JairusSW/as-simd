import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [directory, inputs, results, revision] = process.argv.slice(2);
assert.ok(directory && inputs && results && revision);
const parse = path => JSON.parse(readFileSync(path, "utf8"));
const sha256 = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const { arch, engine, modules } = parse(join(directory, "modules.json"));
assert.equal(arch, "x64");
assert.equal(engine, "wago");
const fixtures = parse(join(inputs, "manifest.json"));
const selected = modules.filter(profile => profile.sameAs === null);
const orders = ["forward", "reverse"];
const measurements = orders.map(order => readFileSync(join(results, order + ".jsonl"), "utf8")
  .trim().split("\n").map(JSON.parse));
assert.ok(measurements.every(rows => rows.length === selected.length * fixtures.length));
for (const { name, sha256: expected } of modules) {
  assert.equal(sha256(join(directory, name + ".wasm")), expected);
}
const geo = ([a, b]) => Math.sqrt(a * b);
for (const fixture of fixtures) {
  const digest = sha256(join(inputs, fixture.file));
  assert.equal(digest, fixture.sha256);
  const size = fixture.length;
  const calls = Math.ceil(8388608 / size);
  const rates = new Map();
  for (const profile of modules) {
    if (profile.sameAs !== null) {
      const alias = rates.get(profile.sameAs);
      assert.ok(alias);
      rates.set(profile.name, alias);
      continue;
    }
    rates.set(profile.name, measurements.map((rows, i) => {
      const matches = rows.filter(row => row.name === fixture.name && row.profile === profile.name);
      assert.equal(matches.length, 1);
      const [row] = matches;
      assert.equal(row.arch, "amd64");
      assert.equal(row.order, orders[i]);
      assert.equal(row.revision, revision);
      assert.equal(row.length, size);
      assert.equal(row.calls, calls);
      assert.equal(row.inputSha256, digest);
      assert.equal(row.moduleSha256, profile.sha256);
      assert.equal(row.samplesNS.length, 9);
      assert.ok(row.samplesNS.every(sample => Number.isFinite(sample) && sample > 0));
      assert.equal(row.medianNS, row.samplesNS.toSorted((a, b) => a - b)[4]);
      return size * calls * 1e9 / (1048576 * row.medianNS);
    }));
  }
  const plain = rates.get("plain");
  const control = rates.get("control");
  for (const [profile, values] of rates) {
    const paired = baseline => values.map((value, i) => value / baseline[i]);
    console.log(JSON.stringify({ fixture: fixture.name, profile, mibps: geo(values), plainMiBps: geo(plain),
      controlMiBps: geo(control), versusPlain: geo(paired(plain)), versusControl: geo(paired(control)),
      plainOrderRatios: paired(plain), controlOrderRatios: paired(control) }));
  }
}
