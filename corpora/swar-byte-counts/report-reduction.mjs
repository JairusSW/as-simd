import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, input, directory] = process.argv.slice(2);
const experiment = process.env.AS_SIMD_BYTE_REDUCTION_EXPERIMENT ?? "multiply";
assert.ok(["multiply", "batches", "compact", "compact-wago", "cursor", "banks"].includes(experiment));
const batches = experiment !== "multiply";
const compact = experiment.startsWith("compact");
const suiteRoot = compact || experiment === "cursor" || experiment === "banks"
  ? "byte-batches-" + experiment : batches ? "byte-batches" : "byte-reduction";
const root = `build/${suiteRoot}/${arch}`;
const results = directory ?? join(root, "results");
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(input);
const median = samples => {
  assert.equal(samples.length, 9);
  return samples.toSorted((a, b) => a - b)[4];
};
const read = file => readFileSync(join(results, file), "utf8").trim().split("\n").map(JSON.parse);
const cases = compact ? ["ordinary", "compact", "compact2", "compact4"] :
  experiment === "cursor" ? ["ordinary", "cursor4", "cursor-compact4"] :
    experiment === "banks" ? ["ordinary", "banks2", "banks4"] :
    batches ? ["ordinary", "batch", "batch4"] : ["ordinary", "multiply"];
const suites = batches ? ["applications"] : ["applications", "text-statistics"];

for (const engine of experiment === "compact-wago" ? ["wago"] : ["v8", "jsc", "wago"]) {
  for (const suite of suites) {
    const modules = cases.map(name => join(root, engine, suite, name + ".wasm"));
    const hashes = modules.map(hash);
    const exportedKernels = path => WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(path)))
      .filter(entry => entry.kind === "function" && !entry.name.startsWith("__"))
      .map(entry => entry.name).sort();
    const kernels = exportedKernels(modules[0]);
    assert.equal(kernels.length, suite === "applications" ? 24 : 2);
    for (const module of modules.slice(1)) assert.deepEqual(exportedKernels(module), kernels);
    const expectedNames = engine === "wago"
      ? cases.flatMap(variant => kernels.map(kernel => `${variant}/${kernel}`)).sort() : kernels;
    for (const size of [65536, 1048576]) {
      for (const candidate of engine === "wago" ? [undefined] : cases.slice(1)) {
        const roundMiB = engine === "wago" && suite === "text-statistics" ? 32 : 4;
        const calls = roundMiB * 1048576 / size;
        const rate = (a, b, units) => roundMiB * units / Math.sqrt(a * b);
        const nameSuffix = batches && candidate ? "-" + candidate : "";
        const forward = read(`${engine}-${suite}${nameSuffix}-forward-${size}.jsonl`);
        const reverse = read(`${engine}-${suite}${nameSuffix}-reverse-${size}.jsonl`);
        const name = row => engine === "wago" ? `${row.name}/${row.kernel}` : row.name;
        for (const entries of [forward, reverse]) assert.deepEqual(entries.map(name).sort(), expectedNames);
        for (const row of forward) {
          const other = reverse.find(entry => name(entry) === name(row));
          if (engine === "wago") {
            const index = cases.indexOf(row.name);
            assert.ok(index >= 0);
            for (const [entry, order] of [[row, "forward"], [other, "reverse"]]) {
              assert.equal(entry.arch, arch === "x64" ? "amd64" : arch);
              assert.equal(entry.order, order);
              assert.equal(entry.inputSha256, inputHash);
              assert.equal(entry.sha256, hashes[index]);
              assert.equal(entry.size, size);
              assert.equal(entry.calls, calls);
              assert.equal(entry.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
              assert.equal(entry.medianNS, median(entry.samplesNS));
            }
            console.log(JSON.stringify({ arch, engine, suite, size, kernel: row.kernel, variant: row.name,
              rate: rate(row.medianNS, other.medianNS, 1e9) }));
          } else {
            const pair = [hashes[0], hashes[cases.indexOf(candidate)]];
            for (const [entry, expected] of [[row, pair], [other, pair.toReversed()]]) {
              assert.equal(entry.arch, arch);
              assert.equal(entry.engine, engine === "v8" ? "V8" : "JavaScriptCore");
              assert.equal(entry.inputSha256, inputHash);
              assert.deepEqual(entry.moduleSha256, expected);
              assert.equal(entry.length, size);
              assert.equal(entry.callsPerRound, calls);
              assert.equal(entry.median, median(entry.samples.map(([a, b]) => a / b)));
            }
            const [ordinary, selected] = [0, 1].map(index => rate(
              median(row.samples.map(times => times[index])),
              median(other.samples.map(times => times[1 - index])), 1000));
            const rates = batches ? { variant: candidate, ordinary, rate: selected } : { ordinary, multiply: selected };
            console.log(JSON.stringify({ arch, engine, suite, size, kernel: row.name, ...rates,
              speedup: Math.sqrt(row.median / other.median) }));
          }
        }
      }
    }
  }
}
