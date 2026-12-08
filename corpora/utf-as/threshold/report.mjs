import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [host, payloadDir, receipts = "corpora/results"] = process.argv.slice(2);
const arch = host === "hub" ? "x64" : "arm64";
const modules = "build/corpora/utf-threshold/" + arch;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const moduleHash = (variant) =>
  hash(readFileSync(join(modules, variant + ".wasm")));
const read = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (xs) => [...xs].sort((a, b) => a - b)[4];
const labels = [
  ["ascii", "The quick brown fox jumps over the lazy dog. "],
  ["mixed", "Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. "],
];
const input = (name, seed, repeats) => {
  if (seed !== undefined) return Buffer.from(seed.repeat(repeats));
  const text = labels.find(([label]) => name === label)?.[1];
  if (text) return Buffer.from(text.repeat(1024));
  return readFileSync(join(payloadDir, name + ".min.json"));
};
const prefix = host + "-utf-threshold-";
for (const file of readdirSync(receipts).filter(
  (f) => f.startsWith(prefix) && f.endsWith("-forward.jsonl"),
)) {
  const f = read(file);
  const r = read(file.replace("-forward", "-reverse"));
  assert.equal(f.length, r.length);
  if (file === prefix + "wago-forward.jsonl") {
    for (const a of f) {
      const b = r.find((x) => x.input === a.input && x.variant === a.variant);
      const source = input(a.input);
      for (const row of [a, b]) {
        assert.equal(row.inputSha256, hash(source));
        assert.equal(row.inputBytes, source.length);
        assert.equal(row.calls, a.calls);
        assert.equal(row.arch, "amd64");
        assert.equal(row.revision, a.revision);
        assert.equal(row.moduleSha256, moduleHash(a.variant));
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      const rate =
        (a.inputBytes * a.calls * 1e9) /
        (1048576 * Math.sqrt(a.medianNS * b.medianNS));
      console.log(
        JSON.stringify({
          engine: "wago",
          input: a.input,
          variant: a.variant,
          rate,
        }),
      );
    }
    continue;
  }
  const kind = file.slice(prefix.length);
  const [, set, baseline, candidate, engine] = kind.match(
    /^(payloads|text)-(0|plain|hand-auto)-(share|sign|both)-(node|bun)-forward\.jsonl$/,
  );
  const hashes = [moduleHash(baseline), moduleHash(candidate)];
  for (const [i, a] of f.entries()) {
    const b = r[i];
    const source =
      set === "text" ? input(undefined, a.seed, a.repeats) : input(a.payload);
    for (const row of [a, b]) {
      assert.equal(row.inputSha256, hash(source));
      assert.equal(row.seed, a.seed);
      assert.equal(row.callsPerRound, a.callsPerRound);
      assert.equal(row.arch, arch);
      assert.equal(row.decode, true);
      assert.equal(row.samples.length, 9);
      assert.equal(
        row.median,
        median(row.samples.map(([first, second]) => first / second)),
      );
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(b.moduleSha256, [...hashes].reverse());
    const rate = (j) =>
      (a.callsPerRound * source.length * 1000) /
      (1048576 *
        Math.sqrt(
          median(a.samples.map((s) => s[j])) *
            median(b.samples.map((s) => s[1 - j])),
        ));
    console.log(
      JSON.stringify({
        engine,
        baseline,
        candidate,
        input: a.payload ?? labels.find(([, seed]) => a.seed === seed)[0],
        reference: rate(0),
        optimized: rate(1),
        speedup: Math.sqrt(a.median / b.median),
      }),
    );
  }
}
