import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = process.argv[2] ?? "build/float-formats/fp32-scale-native";
const read = file => readFileSync(`${root}/${file}`);
const sha = file => createHash("sha256").update(read(file)).digest("hex");
const load = file => read(file + ".jsonl").toString().trim().split("\n").map(JSON.parse);
const profiles = ["simd", "mixed"];
const hashes = profiles.map(profile => sha(profile + ".wasm"));
const orders = ["forward", "reverse"];
const kernels = ["audioGain", "rectifiedGain"];
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};

for (const fixture of ["audio", "sparse", "full"]) {
  const inputSha = sha(fixture + ".bin");
  for (const size of [65536, 1048576]) {
    for (const [runtime, engine] of [["node", "V8"], ["bun", "JavaScriptCore"], ["wago", "Wago"]]) {
      const runs = orders.map(order => load(`${runtime}-${fixture}-${size}-${order}`));
      for (const kernel of kernels) {
        const paired = runs.map((rows, index) => {
          if (runtime === "wago") {
            assert.equal(rows.length, 4);
            return profiles.map((profile, i) => {
              const row = rows.find(row => row.kernel === kernel && row.name === profile);
              assert.deepEqual([row.arch, row.size, row.calls, row.bufferPhase, row.order, row.inputSha256, row.sha256],
                ["arm64", size, 4194304 / size, 0, orders[index], inputSha, hashes[i]]);
              assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
              assert.equal(row.medianNS, median(row.samplesNS));
              return 4e9 / row.medianNS;
            });
          }
          assert.deepEqual(rows.map(row => row.name), kernels);
          const row = rows.find(row => row.name === kernel);
          assert.deepEqual([row.arch, row.engine, row.length, row.callsPerRound, row.bufferPhases, row.inputSha256],
            ["arm64", engine, size, 4194304 / size, [0, 0], inputSha]);
          assert.deepEqual(row.moduleSha256, index === 0 ? hashes : hashes.toReversed());
          return [index, 1 - index].map(column => 4000 / median(row.samples.map(sample => sample[column])));
        });
        const [simd, mixed] = profiles.map((_, i) => Math.sqrt(paired[0][i] * paired[1][i]));
        console.log(JSON.stringify({ fixture, size, engine, kernel, simd, mixed, ratio: mixed / simd }));
      }
    }
  }
}
