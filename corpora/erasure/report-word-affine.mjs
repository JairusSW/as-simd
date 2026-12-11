import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, receipts, suite] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputSha256 = hash(payload);
const defaultComparison = suite === "mixed-default";
const mixed = suite === "mixed" || defaultComparison;
const dir = mixed ? "build/word-affine/mixed" : "build/word-affine";
const profiles = mixed ? ["plain", "swar-0", "swar-1", "hand"] : ["plain", "control", "hand", "auto"];
const kernels = mixed ? ["fieldDouble", "fourFieldDoubles", "countByteBits"] : ["recoverTwo"];
const moduleHash = name => hash(join(dir, name + ".wasm"));
const read = file => readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = values => {
  assert.equal(values.length, 9);
  return [...values].sort((a, b) => a - b)[4];
};

for (const size of mixed ? [65536] : [65536, 1048576]) {
  const calls = 33554432 / size;
  const rate = (forward, reverse, perSecond) =>
    size * calls * perSecond / (1048576 * Math.sqrt(forward * reverse));
  const suffix = mixed ? "" : `-${size}`;
  const wago = ["forward", "reverse"].map(order => {
    const rows = read(`wago-${order}${suffix}.jsonl`);
    const expected = order === "forward" ? profiles : [...profiles].reverse();
    assert.deepEqual(rows.map(row => [row.kernel, row.name]), kernels.flatMap(kernel => expected.map(name => [kernel, name])));
    for (const row of rows) {
      assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
      assert.equal(row.order, order);
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.size, size);
      assert.equal(row.calls, calls);
      assert.equal(row.inputSha256, inputSha256);
      const module = defaultComparison && row.name === "swar-0" ? "wago-default" : row.name;
      assert.equal(row.sha256, moduleHash(module));
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    return Object.fromEntries(rows.map(row => [row.kernel + ":" + row.name, row.medianNS]));
  });
  for (const kernel of kernels) {
    for (const profile of profiles) {
      const key = kernel + ":" + profile;
      const mib = rate(wago[0][key], wago[1][key], 1e9);
      console.log(JSON.stringify({ arch, size, engine: "Wago", profile, kernel, mib }));
    }
  }

  for (const [command, engine, target] of [["node", "V8", "v8"], ["bun", "JavaScriptCore", "jsc"]]) {
    const jsProfiles = defaultComparison ? [`${target}-default`] :
      mixed ? [`${target}-0`, "plain", "hand"] : profiles.slice(0, -1);
    const candidate = mixed ? `${target}-1` : "auto";
    const engineFile = mixed ? target : command;
    for (const profile of jsProfiles) {
      const runs = ["forward", "reverse"].map(order => {
        const rows = read(`${engineFile}-${profile}-${order}${suffix}.jsonl`);
        assert.deepEqual(rows.map(row => row.name), kernels);
        const hashes = [moduleHash(profile), moduleHash(candidate)];
        return rows.map(row => {
          assert.equal(row.arch, arch);
          assert.equal(row.engine, engine);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.inputSha256, inputSha256);
          assert.deepEqual(row.moduleSha256, order === "forward" ? hashes : [...hashes].reverse());
          assert.equal(row.median, median(row.samples.map(([first, second]) => first / second)));
          return order === "forward" ? row.samples : row.samples.map(pair => [...pair].reverse());
        });
      });
      for (const [index, kernel] of kernels.entries()) {
        const [base, auto] = [0, 1].map(i =>
          rate(...runs.map(samples => median(samples[index].map(pair => pair[i]))), 1000));
        console.log(JSON.stringify({ arch, size, engine, profile, kernel, base, auto, speedup: auto / base }));
      }
    }
  }
}
