import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, input, receipts] = process.argv.slice(2);
assert.ok((arch === "arm64" || arch === "x64") && input && receipts);
const modules = join("build/window-streamed", arch);
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = digest(input);
const moduleHash = name => digest(join(modules, name + ".wasm"));
const read = name => readFileSync(join(receipts, name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const orders = ["forward", "reverse"];
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const pairs = [
  ["plain", "roll-stream4-index"], ["roll4", "roll4-index"], ["roll4-index", "roll-stream4-index"],
  ["plain", "pairs-stream4-index"], ["pairs4", "pairs4-index"], ["pairs4-index", "pairs-stream4-index"],
  ["hand8", "pairs-stream4-index"], ["rows/rows-roll4", "rows/rows-roll-stream4-index"],
];

for (const size of [65536, 1048576]) {
  const calls = 4194304 / size;
  const rate = (forward, reverse) => size * calls * 1000 / (1048576 * Math.sqrt(forward * reverse));
  const emit = (engine, kernel, [base, candidate], baselineMiB, candidateMiB) => console.log(JSON.stringify({
    engine, kernel, size, base, candidate, baselineMiB, candidateMiB, speedup: candidateMiB / baselineMiB,
  }));
  for (const [runtime, engine] of [["node", "V8"], ["bun", "JavaScriptCore"]]) {
    for (const pair of pairs) {
      const paths = pair.map(name => name.split("/").at(-1));
      const expected = pair.map(moduleHash);
      const runs = orders.map((order, i) => {
        const rows = read(`${runtime}-${paths.join("-to-")}-${order}-${size}`);
        assert.equal(rows.length, 3);
        const values = rows.map(row => {
          assert.equal(row.engine, engine);
          assert.equal(row.arch, arch);
          assert.equal(row.inputSha256, inputHash);
          assert.deepEqual(row.moduleSha256, i ? expected.toReversed() : expected);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          return [row.name, [0, 1].map(j => median(row.samples.map(sample => sample[i ^ j])))];
        });
        assert.equal(new Set(values.map(([name]) => name)).size, 3);
        return new Map(values);
      });
      for (const [kernel, forward] of runs[0]) {
        const reverse = runs[1].get(kernel);
        emit(engine, kernel, pair, rate(forward[0], reverse[0]), rate(forward[1], reverse[1]));
      }
    }
  }
  for (const rows of [false, true]) {
    const group = pairs.filter(([base]) => base.startsWith("rows/") === rows);
    const names = new Set(group.flat());
    if (rows) names.add("rows/plain");
    const runs = orders.map(order => {
      const entries = read(`wago${rows ? "-rows" : ""}-${order}-${size}`);
      assert.equal(entries.length, names.size * 3);
      const values = entries.map(row => {
        const name = rows ? "rows/" + row.name : row.name;
        assert.ok(names.has(name));
        assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.order, order);
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.sha256, moduleHash(name));
        assert.equal(row.size, size);
        assert.equal(row.calls, calls);
        assert.equal(row.medianNS, median(row.samplesNS));
        return [name + ":" + row.kernel, row.medianNS / 1e6];
      });
      const unique = new Map(values);
      assert.equal(unique.size, entries.length);
      return unique;
    });
    const kernels = new Set([...runs[0].keys()].map(key => key.split(":")[1]));
    assert.equal(kernels.size, 3);
    for (const pair of group) for (const kernel of kernels) {
      const [base, candidate] = pair.map(name => runs.map(run => run.get(name + ":" + kernel)));
      assert.ok([...base, ...candidate].every(Number.isFinite));
      emit("Wago", kernel, pair, rate(...base), rate(...candidate));
    }
  }
}
