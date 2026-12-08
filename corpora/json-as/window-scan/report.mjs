import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [host, receipts = "corpora/results"] = process.argv.slice(2);
const arch = host === "hub" ? "x64" : "arm64";
const root = "build/corpora/json-window";
const modelInputs = join(root, "upstream/assembly/__benches__/payloads");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const moduleHash = (stem) =>
  hash(readFileSync(join(root, arch, stem + ".wasm")));
const modelInput = (name) =>
  readFileSync(join(modelInputs, name + ".min.json"));
const stem = host + "-json-window-";
const read = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (xs) => [...xs].sort((a, b) => a - b)[4];

for (const name of readdirSync(receipts).filter(
  (n) => n.startsWith(stem) && n.endsWith("-forward.jsonl"),
)) {
  const f = read(name);
  const r = read(name.replace("-forward", "-reverse"));
  assert.equal(f.length, r.length);
  if (name === stem + "model-wago-forward.jsonl") {
    assert.equal(f.length, 12);
    for (const a of f) {
      const b = r.find(
        (row) => row.model === a.model && row.profile === a.profile,
      );
      const payload = modelInput(a.model);
      for (const row of [a, b]) {
        assert.equal(row.inputSha256, hash(payload));
        assert.equal(row.moduleSha256, moduleHash(a.model + "-" + a.profile));
        assert.equal(row.arch, "amd64");
        assert.equal(row.revision, a.revision);
        assert.equal(row.calls, a.calls);
        assert.equal(row.length, payload.length);
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      const rate =
        (a.length * a.calls * 1e9) /
        (1048576 * Math.sqrt(a.medianNS * b.medianNS));
      console.log(
        JSON.stringify({
          engine: "Wago",
          model: a.model,
          profile: a.profile,
          rate,
        }),
      );
    }
    continue;
  }
  const [, kind, model, base, candidate, runner] = name
    .slice(stem.length)
    .match(
      /^(scan|model)(?:-(canada|citm_catalog|twitter))?-(plain|0|hand|hand-auto)-(1|prefix4)-(node|bun)-forward\.jsonl$/,
    );
  const hashes = [
    moduleHash((model ?? "scan") + "-" + base),
    moduleHash((model ?? "scan") + "-" + candidate),
  ];
  const engine = runner === "node" ? "V8" : "JavaScriptCore";
  const modelBytes = model ? modelInput(model) : null;
  assert.equal(f.length, model ? 2 : 7);
  for (const [i, a] of f.entries()) {
    const b = r[i];
    const calls = a.calls ?? a.callsPerRound;
    const length = modelBytes?.length ?? a.length;
    const source =
      modelBytes ?? Buffer.from("a".repeat(65535) + '"', "utf16le");
    if (!modelBytes) source.writeUInt16LE(34, length - 2);
    for (const row of [a, b]) {
      assert.equal(row.inputSha256, hash(source));
      assert.equal(row.arch, arch);
      assert.equal(row.engine, engine);
      assert.equal(row.phase, a.phase);
      assert.equal(row.calls ?? row.callsPerRound, calls);
      assert.equal(row.length, a.length);
      assert.equal(row.samples.length, 9);
      assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(b.moduleSha256, [...hashes].reverse());
    const rate = (j) =>
      (length * calls * 1000) /
      (1048576 *
        Math.sqrt(
          median(a.samples.map((x) => x[j])) *
            median(b.samples.map((x) => x[1 - j])),
        ));
    console.log(
      JSON.stringify({
        engine,
        kind,
        model,
        phase: a.phase,
        length,
        base,
        candidate,
        control: rate(0),
        rate: rate(1),
        speedup: Math.sqrt(a.median / b.median),
      }),
    );
  }
}
