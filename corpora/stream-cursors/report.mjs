import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [payload, receipts = "corpora/results"] = process.argv.slice(2);
const profiles = [
  "plain",
  "hand",
  "x64",
  "groups",
  "end4",
  "factor8",
  "end8",
  "factor16",
];
const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const hashes = new Map(
  profiles.map((p) => [
    p,
    digest(join("build/corpora/stream-cursors", p + ".wasm")),
  ]),
);
const input = digest(payload);
const read = (name) =>
  readFileSync(join(receipts, name), "utf8").trim().split("\n").map(JSON.parse);
const median = (xs) => [...xs].sort((a, b) => a - b)[4];
const files = readdirSync(receipts).filter((name) =>
  /^hub-(?:stream-cursors-.*|wago-width(?:-gated)?)-forward(?:-\d+)?\.jsonl$/.test(
    name,
  ),
);
assert.ok(files.length > 0);
for (const file of files) {
  const f = read(file);
  const r = read(file.replace("-forward", "-reverse"));
  assert.equal(f.length, r.length);
  const tuned = file.startsWith("hub-wago-width-");
  const gated = file.startsWith("hub-wago-width-gated-");
  if (tuned || file.startsWith("hub-stream-cursors-wago-")) {
    assert.equal(
      f.length,
      tuned
        ? (f[0].size < 65536 ? 2 : 24) * (gated ? 5 : 4)
        : 24 * profiles.length,
    );
    const wasmHash = (profile) =>
      tuned
        ? digest(join("build/corpora/wago-width", profile + ".wasm"))
        : hashes.get(profile);
    for (const a of f) {
      const b = r.find((x) => x.kernel === a.kernel && x.name === a.name);
      for (const row of [a, b]) {
        assert.equal(row.sha256, wasmHash(a.name));
        assert.equal(row.inputSha256, input);
        assert.equal(row.wagoRevision, a.wagoRevision);
        assert.equal(row.arch, "amd64");
        assert.equal(row.size, a.size);
        assert.equal(
          row.calls,
          tuned ? Math.min(33554432 / row.size, 32768) : 33554432 / row.size,
        );
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      const rate =
        (a.calls * a.size * 1e9) /
        (1048576 * Math.sqrt(a.medianNS * b.medianNS));
      console.log(
        JSON.stringify({
          engine: "wago",
          suite: gated ? "width-gated" : tuned ? "width" : "cursors",
          length: a.size,
          name: a.kernel,
          profile: a.name,
          rate,
        }),
      );
    }
    continue;
  }
  const [, profile, tool, length] = file.match(
    /^hub-stream-cursors-(.*)-(node|bun)-forward-(\d+)\.jsonl$/,
  );
  const expected = [hashes.get("x64"), hashes.get(profile)];
  const engine = tool === "node" ? "V8" : "JavaScriptCore";
  assert.equal(f.length, 24);
  for (const a of f) {
    const b = r.find((row) => row.name === a.name);
    for (const row of [a, b]) {
      assert.equal(row.name, a.name);
      assert.equal(row.inputSha256, input);
      assert.equal(row.arch, "x64");
      assert.equal(row.length, Number(length));
      assert.equal(row.callsPerRound, 33554432 / row.length);
      assert.equal(row.engine, engine);
      assert.equal(row.samples.length, 9);
      assert.equal(
        row.median,
        median(row.samples.map(([first, second]) => first / second)),
      );
    }
    assert.deepEqual(a.moduleSha256, expected);
    assert.deepEqual(b.moduleSha256, [...expected].reverse());
    const rates = (j) =>
      (a.callsPerRound * a.length * 1000) /
      (1048576 *
        Math.sqrt(
          median(a.samples.map((s) => s[j])) *
            median(b.samples.map((s) => s[1 - j])),
        ));
    console.log(
      JSON.stringify({
        engine,
        length: a.length,
        name: a.name,
        profile,
        baseline: rates(0),
        rate: rates(1),
        ratio: Math.sqrt(a.median / b.median),
      }),
    );
  }
}
