import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [modules, payloadFile, results, prefix = ""] = process.argv.slice(2);
const profiles = ["plain", "current", "gp", "mixed", "packed32", "layout"];
const input = readFileSync(payloadFile);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const inputHash = hash(input);
const hashes = new Map(profiles.map(name => [name, hash(readFileSync(join(modules, "canada-" + name + ".wasm")))]));
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.slice().sort((a, b) => a - b)[4];
};
const lines = name => readFileSync(join(results, prefix + name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const orders = ["forward", "reverse"];
const geometric = (left, right) => Math.sqrt(left * right);
function rate(calls, ms) {
  return calls * input.length / 1048576 * 1000 / ms;
}
for (const engine of ["node", "bun"]) {
  for (const candidate of profiles.filter(name => name !== "current")) {
    const pairs = orders.map(order => {
      const row = lines(engine + "-" + candidate + "-" + order).find(r => r.phase === "serialize");
      const names = order === "forward" ? ["current", candidate] : [candidate, "current"];
      assert.equal(row.inputSha256, inputHash);
      assert.deepEqual(row.moduleSha256, names.map(name => hashes.get(name)));
      assert.equal(median(row.samples.map(([a, b]) => a / b)), row.median);
      const rates = names.map((_, i) => rate(row.calls, median(row.samples.map(sample => sample[i]))));
      return order === "forward" ? rates : rates.reverse();
    });
    console.log(engine, candidate,
      geometric(pairs[0][0], pairs[1][0]).toFixed(2), geometric(pairs[0][1], pairs[1][1]).toFixed(2));
  }
}
const wago = orders.map(order => lines("wago-" + order));
for (const candidate of profiles) {
  const values = wago.map((rows, i) => {
    const row = rows.find(r => r.profile === candidate);
    assert.equal(row.order, orders[i]);
    assert.equal(row.phase, "serialize");
    assert.equal(row.inputSha256, inputHash);
    assert.equal(row.moduleSha256, hashes.get(candidate));
    assert.equal(median(row.samplesNS), row.medianNS);
    return rate(row.calls, row.medianNS / 1e6);
  });
  console.log("wago", candidate, geometric(...values).toFixed(2));
}
