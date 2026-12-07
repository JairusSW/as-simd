import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, receiptDir = "corpora/results"] = process.argv.slice(2);
const modules = "build/corpora/stream-order";
const hash = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = hash(payload);
const read = (name) =>
  readFileSync(join(receiptDir, name), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
const median = (values) => [...values].sort((a, b) => a - b)[4];
const rates = (a, r, index) => {
  assert.equal(a.samples.length, 9);
  assert.equal(r.samples.length, 9);
  const duration = Math.sqrt(
    median(a.samples.map((x) => x[index])) *
      median(r.samples.map((x) => x[1 - index])),
  );
  return (a.length * a.callsPerRound * 1000) / (1048576 * duration);
};
for (const file of readdirSync(receiptDir).sort()) {
  const match = file.match(
    new RegExp(
      "^grouped-stores-" +
        arch +
        "-(4|8|i16-pair)-(node|bun)-forward(?:-(\\d+))?\\.jsonl$",
    ),
  );
  if (!match) continue;
  const [, schedule, runtime, length = "65536"] = match;
  const engine = runtime === "node" ? "v8" : "jsc";
  const hashes = ["0", schedule].map((s) =>
    hash(join(modules, `${arch}-${engine}-${s}.wasm`)),
  );
  const opposite = read(file.replace("-forward", "-reverse"));
  const forward = read(file);
  assert.equal(forward.length, 24);
  assert.equal(opposite.length, 24);
  for (const [i, a] of forward.entries()) {
    const r = opposite[i];
    for (const row of [a, r]) {
      assert.equal(row.name, a.name);
      assert.equal(row.arch, arch);
      assert.equal(row.length, Number(length));
      assert.equal(row.callsPerRound, a.callsPerRound);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(
        row.median,
        median(row.samples.map(([first, second]) => first / second)),
      );
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(r.moduleSha256, [...hashes].reverse());
    const baseline = rates(a, r, 0),
      candidate = rates(a, r, 1);
    console.log(
      JSON.stringify({
        arch,
        engine,
        schedule,
        length: a.length,
        name: a.name,
        baseline,
        candidate,
        speedup: Math.sqrt(a.median / r.median),
      }),
    );
  }
}
const wagoFile = `grouped-stores-${arch}-wago-forward.jsonl`;
if (readdirSync(receiptDir).includes(wagoFile)) {
  const reverse = read(wagoFile.replace("-forward", "-reverse"));
  for (const a of read(wagoFile)) {
    const r = reverse.find(
      (row) => row.name === a.name && row.kernel === a.kernel,
    );
    const wasmHash = hash(join(modules, a.name + ".wasm"));
    for (const row of [a, r]) {
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.sha256, wasmHash);
      assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
      assert.equal(row.wagoRevision, a.wagoRevision);
      assert.equal(row.size, a.size);
      assert.equal(row.calls, a.calls);
      assert.equal(row.samplesNS.length, 9);
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    const rate =
      (a.calls * a.size * 1e9) / (1048576 * Math.sqrt(a.medianNS * r.medianNS));
    console.log(
      JSON.stringify({
        arch,
        engine: "wago",
        schedule: a.name,
        length: a.size,
        name: a.kernel,
        rate,
      }),
    );
  }
}
