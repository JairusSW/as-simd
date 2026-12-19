import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
assert.ok(root, "pass the extracted portable-batch directory");
const read = name => readFileSync(join(root, name));
const manifest = JSON.parse(read("manifest.json"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(read("input.bin")), manifest.inputSha256);
for (const [name, expected] of Object.entries(manifest.modules))
  assert.equal(hash(read(name)), expected, name);
const baseline = manifest.modules["baseline.wasm"];
const selected = manifest.modules["selected.wasm"];
const scanners = new Set([
  "base64Alphabet", "countEscapes", "csvSpecials", "dnaCanonical", "hexDigits",
  "htmlTextEscapes", "httpHeaderDelimiters", "jsonWhitespace",
  "markdownEmphasisMarkers", "uriUnreserved", "utf8Codepoints",
]);
const lines = name => read(name).toString().trim().split("\n").map(JSON.parse);
const mean = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
const median = values => [...values].sort((a, b) => a - b)[4];
const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${a} != ${b}`);
let expectedNames;

for (const arch of ["arm64", "x64"]) for (const size of [65536, 1048576]) {
  for (const engine of ["v8", "jsc", "wago"]) {
    const byOrder = {};
    for (const order of ["forward", "reverse"]) {
      const rows = lines(`selected/${arch}/${engine}-${order}-${size}.jsonl`);
      const names = new Set(rows.map(row => engine === "wago" ? row.kernel : row.name));
      assert.equal(names.size, 24);
      if (!expectedNames) expectedNames = names;
      assert.deepEqual(names, expectedNames);
      for (const name of scanners) assert.ok(names.has(name));
      const ratios = new Map();
      if (engine === "wago") {
        assert.equal(rows.length, 72);
        const times = new Map();
        for (const row of rows) {
          assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
          assert.equal(row.size, size);
          assert.equal(row.calls, size === 65536 ? arch === "x64" ? 128 : 64 : 8);
          assert.equal(row.order, order);
          assert.equal(row.inputSha256, manifest.inputSha256);
          assert.equal(row.wagoRevision, manifest.wagoRevision);
          const profileHash = { polyfill: baseline, "swar-portable": manifest.modules["simple.wasm"],
            "batch-8-misses": selected }[row.name];
          assert.ok(profileHash, row.name);
          assert.equal(row.sha256, profileHash);
          assert.equal(row.samplesNS.length, 9);
          assert.ok(row.samplesNS.every(value => value > 0));
          assert.equal(row.medianNS, median(row.samplesNS));
          assert.ok(!times.has(`${row.kernel}/${row.name}`));
          times.set(`${row.kernel}/${row.name}`, row.medianNS);
        }
        for (const name of names)
          ratios.set(name, times.get(`${name}/polyfill`) / times.get(`${name}/batch-8-misses`));
      } else {
        assert.equal(rows.length, 24);
        for (const row of rows) {
          assert.equal(row.arch, arch);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, size === 65536 ? 64 : 8);
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(row.inputSha256, manifest.inputSha256);
          assert.deepEqual(row.moduleSha256, order === "forward" ? [baseline, selected] : [selected, baseline]);
          assert.equal(row.samples.length, 9);
          assert.ok(row.samples.every(pair => pair.length === 2 && pair.every(value => value > 0)));
          close(row.median, median(row.samples.map(([a, b]) => a / b)));
          assert.ok(!ratios.has(row.name));
          ratios.set(row.name, order === "forward" ? row.median : 1 / row.median);
        }
      }
      assert.deepEqual(new Set(ratios.keys()), names);
      byOrder[order] = ratios;
    }
    const paired = new Map([...expectedNames].map(name =>
      [name, Math.sqrt(byOrder.forward.get(name) * byOrder.reverse.get(name))]));
    const scannerMean = mean([...scanners].map(name => paired.get(name)));
    const cohortMean = mean([...paired.values()]);
    console.log(JSON.stringify({ arch, engine, size, scannerMean, cohortMean }));
  }
}
