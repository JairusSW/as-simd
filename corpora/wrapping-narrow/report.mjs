import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, receipts = "corpora/results"] = process.argv.slice(2);
const modules = "build/corpora/wrapping-narrow/" + arch;
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const hash = (variant) => sha(join(modules, variant + ".wasm"));
const inputSha256 = sha(payload);
const read = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (xs) => [...xs].sort((a, b) => a - b)[4];
const stem = "wrapping-narrow-" + arch + "-";
for (const file of readdirSync(receipts).filter(
  (f) => f.startsWith(stem) && f.includes("-forward"),
)) {
  const forward = read(file);
  const reverse = read(file.replace("-forward", "-reverse"));
  assert.equal(forward.length, reverse.length);
  const name = file.slice(stem.length);
  if (name === "wago-forward.jsonl") {
    for (const a of forward) {
      const r = reverse.find(
        (row) => row.kernel === a.kernel && row.name === a.name,
      );
      for (const row of [a, r]) {
        assert.equal(row.sha256, hash(row.name));
        assert.equal(row.inputSha256, inputSha256);
        assert.equal(row.arch, "amd64");
        assert.equal(row.wagoRevision, a.wagoRevision);
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      const rate =
        (a.calls * a.size * 1e9) /
        (1048576 * Math.sqrt(a.medianNS * r.medianNS));
      console.log(
        JSON.stringify({
          engine: "wago",
          name: a.kernel,
          profile: a.name,
          rate,
        }),
      );
    }
    continue;
  }
  const [, baseline, engine, length] = name.match(
    /^(plain|control|hand|hand-auto)-(node|bun)-forward-(\d+)\.jsonl$/,
  );
  const hashes = [hash(baseline), hash("auto")];
  assert.equal(forward.length, 3);
  for (const [i, a] of forward.entries()) {
    const r = reverse[i];
    for (const row of [a, r]) {
      assert.equal(row.name, a.name);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.arch, arch);
      assert.equal(row.callsPerRound, a.callsPerRound);
      assert.equal(row.length, Number(length));
      assert.equal(row.samples.length, 9);
      assert.equal(row.median, median(row.samples.map(([b, c]) => b / c)));
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(r.moduleSha256, [...hashes].reverse());
    const rate = (j) =>
      (a.callsPerRound * a.length * 1000) /
      (1048576 *
        Math.sqrt(
          median(a.samples.map((x) => x[j])) *
            median(r.samples.map((x) => x[1 - j])),
        ));
    console.log(
      JSON.stringify({
        baseline,
        engine,
        length: a.length,
        name: a.name,
        control: rate(0),
        candidate: rate(1),
        speedup: Math.sqrt(a.median / r.median),
      }),
    );
  }
}
