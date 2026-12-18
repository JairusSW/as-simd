import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [root, ...hosts] = process.argv.slice(2);
assert.ok(root && hosts.length);
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = hash(join(root, "input.bin"));
const profiles = {
  locals: [["native", "auto"], ["control", "auto"]],
  split: [["default", "split"], ["default", "add"]],
};
const revision = "227dfd64ddb3760ae8547eb69a27da38c6cd8676";
const roundMiB = 4;
const roundBytes = roundMiB * 1048576;
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return [...values].sort((a, b) => a - b)[4];
};
const parse = path => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);

for (const host of hosts) for (const [suite, comparisons] of Object.entries(profiles)) {
  const digest = new Map([...new Set(comparisons.flat())].map(name => [name, hash(join(root, suite, name + ".wasm"))]));
  for (const phase of [0, 1]) for (const length of [65536, 1048576]) {
    const wago = new Map(["forward", "reverse"].map(order => [order,
      parse(join(root, suite, host, `wago-${phase}-${length}-${order}.jsonl`))]));
    for (const [baseline, profile] of comparisons) for (const engine of ["v8", "jsc", "wago"]) {
      const label = suite === "locals" ? baseline : profile;
      const rows = engine === "wago" ? wago : new Map(["forward", "reverse"].map(order => [order,
        parse(join(root, suite, host, `${engine}-${label}-${phase}-${length}-${order}.jsonl`))]));
      for (const kernel of ["maximum", "minimum"]) {
        const results = [...rows].map(([order, data]) => {
          if (engine === "wago") {
            const times = [baseline, profile].map(name => {
              const [row, ...rest] = data.filter(row => row.kernel === kernel && row.name === name);
              assert.ok(row && !rest.length);
              assert.equal(row.inputSha256, inputSha256);
              assert.equal(row.sha256, digest.get(name));
              assert.equal(row.wagoRevision, revision);
              assert.equal(row.bufferPhase, phase);
              assert.equal(row.size, length);
              assert.equal(row.order, order);
              assert.equal(row.calls * length, roundBytes);
              return median(row.samplesNS) / 1e6;
            });
            return { elapsed: times[1], speedup: times[0] / times[1] };
          }
          const [row, ...rest] = data.filter(row => row.name === kernel);
          assert.ok(row && !rest.length);
          const at = Number(order === "forward");
          assert.deepEqual(row.moduleSha256, at ? [digest.get(baseline), digest.get(profile)] : [digest.get(profile), digest.get(baseline)]);
          assert.equal(row.inputSha256, inputSha256);
          assert.deepEqual(row.bufferPhases, [phase, phase]);
          assert.equal(row.callsPerRound * length, roundBytes);
          return {
            elapsed: median(row.samples.map(sample => sample[at])),
            speedup: median(row.samples.map(sample => sample[1 - at] / sample[at])),
          };
        });
        console.log(JSON.stringify({
          host, suite, engine, phase, length, kernel, baseline, profile,
          mibPerSecond: roundMiB * 1000 / Math.sqrt(results[0].elapsed * results[1].elapsed),
          speedup: Math.sqrt(results[0].speedup * results[1].speedup),
        }));
      }
    }
  }
}
