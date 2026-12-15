import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, native, inputs, revision, words, results = join(native, "results")] = process.argv.slice(2);
assert.ok((arch === "arm64" || arch === "x64") && native && inputs && revision,
  "usage: report-structural.mjs ARCH NATIVE INPUTS WAGO_REVISION [WORDS] [RESULTS]");
const sizes = [65536, 1048576];
const kernels = ["structural", "nonClosing"];
const orders = ["forward", "reverse"];
const wagoArch = arch === "x64" ? "amd64" : "arm64";
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = length => hash(join(inputs, `utf16-${length}.bin`));
const moduleHash = (directory, profile) => hash(join(directory, profile + ".wasm"));
const read = name => readFileSync(join(results, name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
}
function emit(engine, profile, length, kernel, baseline, baselineRates, rates, ratios) {
  const geo = ([a, b]) => Math.sqrt(a * b);
  console.log(JSON.stringify({ arch, engine, profile, length, kernel, baseline,
    baselineMiBps: geo(baselineRates), candidateMiBps: geo(rates), ratio: geo(ratios), orderRatios: ratios }));
}

for (const [directory, tag] of [[native, ""], ...(words ? [[words, "words-"]] : [])]) {
  for (const engine of ["v8", "jsc"]) {
    const candidate = tag ? "count" : engine + "-1";
    const controls = tag ? ["plain", "control"] : ["plain", engine + "-0", "hand"];
    for (const length of sizes) {
      const input = inputHash(length);
      const calls = 33554432 / length;
      for (const control of controls) {
        const modules = [moduleHash(directory, control), moduleHash(directory, candidate)];
        const runs = orders.map((order, i) => {
          const rows = read(`${tag}${engine}-${length}-${control}-${order}`);
          assert.deepEqual(rows.map(row => row.name).toSorted(), kernels.toSorted());
          for (const row of rows) {
            assert.equal(row.arch, arch);
            assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
            assert.equal(row.length, length);
            assert.equal(row.callsPerRound, calls);
            assert.equal(row.inputSha256, input);
            assert.deepEqual(row.moduleSha256, i ? modules.toReversed() : modules);
            assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          }
          return rows;
        });
        for (const kernel of kernels) {
          const pair = runs.map(rows => rows.find(row => row.name === kernel));
          const rate = (row, i) => length * calls * 1000 / (1048576 * median(row.samples.map(sample => sample[i])));
          emit(engine, tag ? "swar" : "simd", length, kernel, control, pair.map((row, i) => rate(row, i)),
            pair.map((row, i) => rate(row, 1 - i)), [pair[0].median, 1 / pair[1].median]);
        }
      }
    }
  }
  const modes = tag ? ["plain", "control", "count", "mask"] : ["plain", "wago-0", "hand", "wago-1"];
  const sums = orders.map((order, i) => {
    const rows = read(`${tag}wago-${order}`);
    assert.equal(rows.length, modes.length * sizes.length * kernels.length);
    const out = new Map();
    for (const length of sizes) {
      const input = inputHash(length);
      const calls = Math.ceil(8388608 / length);
      for (const kernel of kernels) {
        for (const mode of modes) {
          const matches = rows.filter(row => row.name === kernel && row.length === length && row.profile === mode);
          assert.equal(matches.length, 1);
          const [row] = matches;
          assert.equal(row.arch, wagoArch);
          assert.equal(row.order, orders[i]);
          assert.equal(row.revision, revision);
          assert.equal(row.calls, calls);
          assert.equal(row.inputSha256, input);
          assert.equal(row.moduleSha256, moduleHash(directory, mode));
          assert.equal(row.medianNS, median(row.samplesNS));
          out.set(`${length}-${kernel}-${mode}`, length * calls * 1e9 / (1048576 * row.medianNS));
        }
      }
    }
    return out;
  });
  for (const length of sizes) for (const kernel of kernels) {
    const rates = mode => sums.map(sum => sum.get(`${length}-${kernel}-${mode}`));
    const candidate = rates(tag ? "count" : "wago-1");
    for (const control of modes.filter(mode => mode !== (tag ? "count" : "wago-1"))) {
      const baseline = rates(control);
      emit("wago", tag ? "swar" : "simd", length, kernel, control, baseline, candidate,
        candidate.map((value, i) => value / baseline[i]));
    }
  }
}
