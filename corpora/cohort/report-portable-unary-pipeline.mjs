import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
assert.ok(root, "pass the extracted portable-unary directory");
const read = path => readFileSync(join(root, path));
const manifest = JSON.parse(read("manifest.json"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(read("input.bin")), manifest.inputSha256);
for (const [name, expected] of Object.entries(manifest.modules))
  assert.equal(hash(read(name)), expected, name);
const profiles = { plain: "plain.wasm", hand: "hand.wasm", portable: "control.wasm",
  pipe4: "selected.wasm", end4: "end4.wasm" };
const changed = manifest.changedExports;
assert.equal(changed.length, 6);
const lines = path => read(path).toString().trim().split("\n").map(JSON.parse);
const median = values => [...values].sort((a, b) => a - b)[4];
const geo = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${a} != ${b}`);
const cases = [
  { size: 1048576, phase: undefined, suffix: "", label: "aligned-1MiB" },
  { size: 65536, phase: 0, suffix: "-65536-phase0", label: "aligned-64KiB" },
  { size: 1048576, phase: 1, suffix: "-1048576-phase1", label: "misaligned-1MiB" },
];
let expectedNames;

for (const arch of ["arm64", "x64"]) for (const { size, phase, suffix, label } of cases)
  for (const engine of ["v8", "jsc", "wago"]) {
    const byOrder = {};
    const stock = {};
    for (const order of ["forward", "reverse"]) {
      const names = new Set();
      const ratios = new Map();
      if (engine === "wago") {
        const rows = lines(`receipts/${arch}/wago-${order}${suffix}.jsonl`);
        assert.equal(rows.length, 120);
        const times = new Map();
        for (const row of rows) {
          assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
          assert.equal(row.size, size);
          assert.equal(row.calls, 8388608 / size);
          assert.equal(row.order, order);
          assert.equal(row.bufferPhase, phase);
          assert.equal(row.inputSha256, manifest.inputSha256);
          assert.equal(row.wagoRevision, manifest.wagoRevision);
          assert.ok(profiles[row.name], row.name);
          assert.equal(row.sha256, manifest.modules[profiles[row.name]]);
          assert.equal(row.samplesNS.length, 9);
          assert.ok(row.samplesNS.every(value => value > 0));
          assert.equal(row.medianNS, median(row.samplesNS));
          assert.ok(!times.has(`${row.kernel}/${row.name}`));
          times.set(`${row.kernel}/${row.name}`, row.medianNS);
          names.add(row.kernel);
        }
        for (const name of names) {
          ratios.set(name, times.get(`${name}/portable`) / times.get(`${name}/pipe4`));
          if (!stock[order]) stock[order] = new Map();
          stock[order].set(name, times.get(`${name}/plain`) / times.get(`${name}/pipe4`));
        }
      } else {
        const runtime = engine === "v8" ? "node" : "bun";
        for (const candidate of phase === undefined ? ["pipe4", "end4"] : ["pipe4"]) {
          const rows = lines(`receipts/${arch}/${candidate}-${runtime}-${order}${suffix}.jsonl`);
          assert.equal(rows.length, 24);
          for (const row of rows) {
            assert.equal(row.arch, arch);
            assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
            assert.equal(row.length, size);
            assert.equal(row.callsPerRound, 8388608 / size);
            assert.equal(row.inputSha256, manifest.inputSha256);
            assert.deepEqual(row.bufferPhases, phase === undefined ? undefined : [phase, phase]);
            const pair = order === "forward" ? ["control.wasm", profiles[candidate]] :
              [profiles[candidate], "control.wasm"];
            assert.deepEqual(row.moduleSha256, pair.map(name => manifest.modules[name]));
            assert.equal(row.samples.length, 9);
            assert.ok(row.samples.every(pair => pair.length === 2 && pair.every(value => value > 0)));
            close(row.median, median(row.samples.map(([a, b]) => a / b)));
            if (candidate === "pipe4") {
              assert.ok(!ratios.has(row.name));
              ratios.set(row.name, order === "forward" ? row.median : 1 / row.median);
              names.add(row.name);
            }
          }
        }
      }
      assert.equal(names.size, 24);
      if (!expectedNames) expectedNames = names;
      assert.deepEqual(names, expectedNames);
      for (const name of changed) assert.ok(names.has(name));
      byOrder[order] = ratios;
    }
    const ratio = new Map([...expectedNames].map(name =>
      [name, Math.sqrt(byOrder.forward.get(name) * byOrder.reverse.get(name))]));
    const output = { arch, engine, case: label,
      changedMean: geo(changed.map(name => ratio.get(name))), cohortMean: geo([...ratio.values()]),
      minChanged: Math.min(...changed.map(name => ratio.get(name))) };
    if (engine === "wago" && phase === undefined) {
      const versusStock = new Map([...expectedNames].map(name =>
        [name, Math.sqrt(stock.forward.get(name) * stock.reverse.get(name))]));
      output.vsStock = geo([...versusStock.values()]);
      output.at150 = [...versusStock.values()].filter(value => value >= 1.5).length;
    }
    console.log(JSON.stringify(output));
  }

const repeated = {};
for (const order of ["forward", "reverse"]) {
  const rows = lines(`receipts/arm64/repeat-jsc-${order}.jsonl`);
  assert.equal(rows.length, 24);
  const ratios = new Map();
  for (const row of rows) {
    assert.equal(row.arch, "arm64");
    assert.equal(row.engine, "JavaScriptCore");
    assert.equal(row.length, 1048576);
    assert.equal(row.inputSha256, manifest.inputSha256);
    assert.deepEqual(row.bufferPhases, [1, 1]);
    const pair = order === "forward" ? ["control.wasm", "selected.wasm"] :
      ["selected.wasm", "control.wasm"];
    assert.deepEqual(row.moduleSha256, pair.map(name => manifest.modules[name]));
    assert.equal(row.samples.length, 9);
    close(row.median, median(row.samples.map(([a, b]) => a / b)));
    assert.ok(!ratios.has(row.name));
    ratios.set(row.name, order === "forward" ? row.median : 1 / row.median);
  }
  assert.deepEqual(new Set(ratios.keys()), expectedNames);
  repeated[order] = ratios;
}
const repeatRatio = new Map([...expectedNames].map(name =>
  [name, Math.sqrt(repeated.forward.get(name) * repeated.reverse.get(name))]));
console.log(JSON.stringify({ arch: "arm64", engine: "jsc", case: "misaligned-1MiB-repeat",
  changedMean: geo(changed.map(name => repeatRatio.get(name))), cohortMean: geo([...repeatRatio.values()]) }));
