import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [payloads, modules = "build/utf-surrogate-mask", receipts = "corpora/results"] = process.argv.slice(2);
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
function median(values) {
  assert.equal(values.length, 9);
  return [...values].sort((a, b) => a - b)[4];
}
const rate = (bytes, calls, a, b, clock) =>
  bytes * calls * clock / (1048576 * Math.sqrt(a * b));
function read(stem, order) {
  return readFileSync(join(receipts, "hub-utf-surrogate-mask-" + stem + "-" + order + ".jsonl"), "utf8")
    .trim().split("\n").map(JSON.parse);
}

for (const [cmd, hint, engine] of [["node", "v8", "V8"], ["bun", "jsc", "JavaScriptCore"]]) {
  for (const variant of ["plain", "hand", "lazy", "auto", "pack", "auto-pack"]) {
    for (const suite of ["synthetic", "documents"]) {
      const stem = [cmd, variant, suite].join("-");
      const forward = read(stem, "forward");
      const reverse = read(stem, "reverse");
      assert.equal(forward.length, suite === "synthetic" ? 4 : 3);
      assert.equal(reverse.length, forward.length);
      for (const a of forward) {
        const b = reverse.find(row => row.seed === a.seed);
        const input = synthetic.get(a.seed) ?? a.seed;
        const bytes = inputs.get(input);
        const calls = suite === "synthetic" ? 128 : Math.ceil(16777216 / bytes.length);
        const hashes = [moduleSha(hint, "control"), moduleSha(hint, variant)];
        for (const [i, row] of [a, b].entries()) {
          assert.equal(row.arch, "x64");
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
          engine, variant, input, control: throughput(0), rate: throughput(1),
          paired: Math.sqrt(a.median / b.median),
        }));
      }
    }
  }
}

for (const [batch, profiles] of [
  ["hand", ["plain", "control", "hand", "lazy"]],
  ["packed", ["plain", "control", "auto", "pack"]],
  ["automatic", ["plain", "control", "auto-pack"]],
]) {
  const tables = ["forward", "reverse"].map(order => {
    const data = read("wago-" + batch, order);
    const table = new Map();
    assert.equal(data.length, inputs.size * profiles.length);
    for (const row of data) {
      const input = inputs.get(row.input);
      assert.ok(profiles.includes(row.variant));
      assert.equal(row.arch, "amd64");
      assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.order, order);
      assert.equal(row.inputBytes, input.length);
      assert.equal(row.inputSha256, sha(input));
      assert.equal(row.calls, Math.ceil(16777216 / input.length));
      assert.equal(row.moduleSha256, moduleSha("wago", row.variant));
      assert.equal(row.medianNS, median(row.samplesNS));
      table.set(row.input + "/" + row.variant, row);
    }
    assert.equal(table.size, data.length);
    return table;
  });
  for (const input of inputs.keys()) {
    const throughput = name => {
      const [a, b] = tables.map(table => table.get(input + "/" + name));
      return rate(a.inputBytes, a.calls, a.medianNS, b.medianNS, 1e9);
    };
    for (const variant of profiles.filter(name => name !== "control")) {
      console.log(JSON.stringify({ engine: "Wago", batch, variant, input,
        control: throughput("control"), rate: throughput(variant) }));
    }
  }
}
