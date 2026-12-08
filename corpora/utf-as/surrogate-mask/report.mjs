import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lateRuns } from "../late-runs.mjs";

const [payloads, modules = "build/utf-surrogate-mask", receipts = "corpora/results",
  suite = "surrogate-mask"] = process.argv.slice(2);
assert.ok(suite === "surrogate-mask" || suite === "widen");
const widening = suite === "widen";
const variants = widening
  ? ["zip-high", "zip-both", "zip-auto", "load", "load-test", "four-byte", "four-dispatch",
    "four-prefix", "auto-prefix", "auto-plain", "auto-hand", "plain", "reentry", "adaptive", "fused", "fused-plain"]
  : ["plain", "hand", "lazy", "auto", "pack", "auto-pack"];
const baselines = new Map([
  ["zip-auto", "zip-both"], ["auto-plain", "plain"], ["auto-hand", "four-prefix"],
  ["resume", "auto-prefix"], ["adaptive", "auto-prefix"], ["reentry", "auto-prefix"],
  ["fused-plain", "plain"],
]);
const lateBatches = new Set(["resume", "reentry", "adaptive", "fused", "fused-plain"]);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const moduleSha = (hint, name) =>
  sha(readFileSync(join(modules, name === "plain" ? "plain.wasm" : hint + "/" + name + ".wasm")));
const synthetic = new Map([
  ["The quick brown fox jumps over the lazy dog. ", "ascii"],
  ["Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. ", "mixed"],
  ["𐐷🎵🚀𠮷𝄞", "𐐷🎵🚀𠮷𝄞"],
  ["a🎵é中𐐷b🚀ø好𝄞", "a🎵é中𐐷b🚀ø好𝄞"],
]);
const inputs = new Map([...synthetic].map(([seed, name]) => [name, Buffer.from(seed.repeat(1024))]));
for (const name of ["canada", "citm_catalog", "twitter"]) {
  inputs.set(name, readFileSync(join(payloads, name + ".min.json")));
}
const late = new Map([...lateRuns].map(([name, text]) => [name, Buffer.from(text)]));
function median(values) {
  assert.equal(values.length, 9);
  return [...values].sort((a, b) => a - b)[4];
}
const rate = (bytes, calls, a, b, clock) =>
  bytes * calls * clock / (1048576 * Math.sqrt(a * b));
function read(host, stem, order) {
  return readFileSync(join(receipts, host + "-utf-" + suite + "-" + stem + "-" + order + ".jsonl"), "utf8")
    .trim().split("\n").map(JSON.parse);
}

const hosts = widening ? [["hub", "x64"], ["arm64", "arm64"]] : [["hub", "x64"]];
for (const [host, arch] of hosts) {
  for (const [cmd, target, engine] of [["node", "v8", "V8"], ["bun", "jsc", "JavaScriptCore"]]) {
    const hint = widening ? arch + "-" + target : target;
    for (const variant of variants) {
      const sets = ["synthetic", "documents"];
      if (lateBatches.has(variant)) sets.push("late");
      for (const set of sets) {
        const stem = [cmd, variant, set].join("-");
        const forward = read(host, stem, "forward");
        const reverse = read(host, stem, "reverse");
        assert.equal(forward.length, set === "synthetic" ? 4 : 3);
        assert.equal(reverse.length, forward.length);
        for (const a of forward) {
          const b = reverse.find(row => row.seed === a.seed);
          const input = synthetic.get(a.seed) ?? a.seed;
          const bytes = inputs.get(input) ?? late.get(input);
          const calls = set === "documents" ? Math.ceil(16777216 / bytes.length) : 128;
          const baseline = variant === "fused" && arch === "arm64"
            ? "auto-prefix" : baselines.get(variant) ?? "control";
          const candidate = variant === "auto-plain" || variant === "auto-hand" ? "auto-prefix"
            : variant === "fused-plain" ? "fused" : variant;
          const hashes = [moduleSha(hint, baseline), moduleSha(hint, candidate)];
          for (const [i, row] of [a, b].entries()) {
            assert.equal(row.arch, arch);
            assert.equal(row.engine, engine);
            assert.equal(row.decode, true);
            assert.equal(row.inputSha256, sha(bytes));
            assert.equal(row.callsPerRound, calls);
            assert.deepEqual(row.moduleSha256, i ? [...hashes].reverse() : hashes);
            assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
          }
          const throughput = i => rate(bytes.length, calls,
            median(a.samples.map(values => values[i])), median(b.samples.map(values => values[1 - i])), 1000);
          console.log(JSON.stringify({
            ...(widening ? { host } : {}),
            engine, variant, input, control: throughput(0), rate: throughput(1),
            paired: Math.sqrt(a.median / b.median),
          }));
        }
      }
    }
  }
}

const wagoBatches = widening ? [
  ["layouts", ["control", "zip-high", "zip-both", "load", "load-test", "plain"]],
  ["zip-auto", ["zip-both", "zip-auto"]],
  ["four-byte", ["control", "four-byte"]],
  ["four-dispatch", ["control", "four-dispatch"]],
  ["four-prefix", ["control", "four-prefix"]],
  ["auto-prefix", ["control", "auto-prefix"]],
  ["auto-plain", ["plain", "auto-prefix"]],
  ["auto-hand", ["four-prefix", "auto-prefix"]],
  ["resume", ["auto-prefix", "reentry", "adaptive"]],
  ["fused", ["control", "fused"]],
  ["fused-plain", ["plain", "fused"]],
] : [
  ["hand", ["plain", "control", "hand", "lazy"]],
  ["packed", ["plain", "control", "auto", "pack"]],
  ["automatic", ["plain", "control", "auto-pack"]],
];
for (const [batch, profiles] of wagoBatches) {
  const control = baselines.get(batch) ?? "control";
  const fixtures = lateBatches.has(batch) ? new Map([...inputs, ...late]) : inputs;
  const tables = ["forward", "reverse"].map(order => {
    const data = read("hub", "wago-" + batch, order);
    const table = new Map();
    assert.equal(data.length, fixtures.size * profiles.length);
    for (const row of data) {
      const input = fixtures.get(row.input);
      assert.ok(profiles.includes(row.variant));
      assert.equal(row.arch, "amd64");
      assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.order, order);
      assert.equal(row.inputBytes, input.length);
      assert.equal(row.inputSha256, sha(input));
      assert.equal(row.calls, Math.ceil(16777216 / input.length));
      assert.equal(row.moduleSha256, moduleSha(widening ? "x64-wago" : "wago", row.variant));
      assert.equal(row.medianNS, median(row.samplesNS));
      table.set(row.input + "/" + row.variant, row);
    }
    assert.equal(table.size, data.length);
    return table;
  });
  for (const input of fixtures.keys()) {
    const throughput = name => {
      const [a, b] = tables.map(table => table.get(input + "/" + name));
      return rate(a.inputBytes, a.calls, a.medianNS, b.medianNS, 1e9);
    };
    for (const variant of profiles.filter(name => name !== control)) {
      console.log(JSON.stringify({ ...(widening ? { host: "hub" } : {}), engine: "Wago", batch, variant, input,
        control: throughput(control), rate: throughput(variant) }));
    }
  }
}
