import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
assert.ok(dir, "usage: node report-selective-gate.mjs EXTRACTED_CAPTURE");
const read = (name) => readFileSync(join(dir, name));
const lines = (name) =>
  read(name).toString().trim().split("\n").map(JSON.parse);
const hash = (name) => createHash("sha256").update(read(name)).digest("hex");
const median = (values) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const manifest = JSON.parse(read("manifest.json"));
for (const [name, expected] of Object.entries(manifest.sha256))
  assert.equal(hash(name), expected, name);

for (const fixture of ["selective", "dense"]) {
  const input = fixture === "selective" ? "input.bin" : "dense.bin";
  const inputHash = hash(input);
  const rows = [];
  for (const engine of ["v8", "jsc", "wago"]) {
    const [forward, reverse] = ["forward", "reverse"].map((order) =>
      lines(`${fixture}-${engine}-${order}.jsonl`),
    );
    let ratios;
    if (engine === "v8") {
      const a = forward.find((row) => row.name === "dnaCanonical");
      const b = reverse.find((row) => row.name === "dnaCanonical");
      assert.ok(a && b);
      assert.equal(forward.length, 24);
      assert.equal(reverse.length, 24);
      for (const row of [a, b]) {
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.length, 1048576);
        assert.equal(row.callsPerRound, 32);
        assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
      }
      assert.deepEqual(a.moduleSha256, [
        hash("default.wasm"),
        hash("selective.wasm"),
      ]);
      assert.deepEqual(b.moduleSha256, [...a.moduleSha256].reverse());
      ratios = [a.median, 1 / b.median];
    } else if (engine === "jsc") {
      const [a] = forward,
        [b] = reverse;
      assert.equal(forward.length, 1);
      assert.equal(reverse.length, 1);
      for (const row of [a, b]) {
        assert.equal(row.kernel, "dnaCanonical");
        assert.equal(row.length, 1048576);
        assert.equal(row.calls, 32);
        assert.equal(row.samples.length, 9);
      }
      ratios = [
        median(a.samples.map(([x, y]) => x / y)),
        1 / median(b.samples.map(([x, y]) => x / y)),
      ];
    } else {
      const get = (all, name) =>
        all.find((row) => row.kernel === "dnaCanonical" && row.name === name);
      assert.equal(forward.length, 24 * 4);
      assert.equal(reverse.length, 24 * 4);
      ratios = [forward, reverse].map((all) => {
        const base = get(all, "portable"),
          selected = get(all, "selective");
        assert.ok(base && selected);
        for (const row of [base, selected]) {
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.size, 1048576);
          assert.equal(row.calls, 32);
          assert.equal(row.medianNS, median(row.samplesNS));
          assert.equal(
            row.sha256,
            hash(row.name === "portable" ? "default.wasm" : "selective.wasm"),
          );
          assert.equal(row.wagoRevision, manifest.wagoRevision);
        }
        return base.medianNS / selected.medianNS;
      });
    }
    rows.push({
      engine,
      forward: Number(ratios[0].toFixed(3)),
      reverse: Number(ratios[1].toFixed(3)),
    });
  }
  console.log(
    JSON.stringify({ fixture, inputSha256: inputHash, ratios: rows }),
  );
}
