import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, input, results = `build/byte-reduction/${arch}/results`] = process.argv.slice(2);
const root = `build/byte-reduction/${arch}`;
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(input);
const median = samples => {
  assert.equal(samples.length, 9);
  return samples.toSorted((a, b) => a - b)[4];
};
const read = file => readFileSync(join(results, file), "utf8").trim().split("\n").map(JSON.parse);
const cases = ["ordinary", "multiply"];

for (const engine of ["v8", "jsc", "wago"]) {
  for (const suite of ["applications", "text-statistics"]) {
    const modules = cases.map(name => join(root, engine, suite, name + ".wasm"));
    const hashes = modules.map(hash);
    const exportedKernels = path => WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(path)))
      .filter(entry => entry.kind === "function" && !entry.name.startsWith("__"))
      .map(entry => entry.name).sort();
    const kernels = exportedKernels(modules[0]);
    assert.equal(kernels.length, suite === "applications" ? 24 : 2);
    assert.deepEqual(exportedKernels(modules[1]), kernels);
    const expectedNames = engine === "wago"
      ? cases.flatMap(variant => kernels.map(kernel => `${variant}/${kernel}`)).sort() : kernels;
    for (const size of [65536, 1048576]) {
      const roundMiB = engine === "wago" && suite === "text-statistics" ? 32 : 4;
      const calls = roundMiB * 1048576 / size;
      const rate = (a, b, units) => roundMiB * units / Math.sqrt(a * b);
      const forward = read(`${engine}-${suite}-forward-${size}.jsonl`);
      const reverse = read(`${engine}-${suite}-reverse-${size}.jsonl`);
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
          for (const [entry, expected] of [[row, hashes], [other, hashes.toReversed()]]) {
            assert.equal(entry.arch, arch);
            assert.equal(entry.engine, engine === "v8" ? "V8" : "JavaScriptCore");
            assert.equal(entry.inputSha256, inputHash);
            assert.deepEqual(entry.moduleSha256, expected);
            assert.equal(entry.length, size);
            assert.equal(entry.callsPerRound, calls);
            assert.equal(entry.median, median(entry.samples.map(([a, b]) => a / b)));
          }
          const [ordinary, multiply] = [0, 1].map(index => rate(
            median(row.samples.map(times => times[index])),
            median(other.samples.map(times => times[1 - index])), 1000));
          console.log(JSON.stringify({ arch, engine, suite, size, kernel: row.name, ordinary, multiply,
            speedup: Math.sqrt(row.median / other.median) }));
        }
      }
    }
  }
}
