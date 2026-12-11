import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { lateRuns } from "../late-runs.mjs";

const [payloads, receipts, ...requested] = process.argv.slice(2);
const architectures = requested.length ? requested : ["arm64", "x64"];
const profiles = (process.env.UTF_PACKING_PROFILES ?? "plain hand packed dot hybrid hybrid-dot half words").split(" ");
const modules = process.env.UTF_PACKING_DIR ?? "build/utf-packing";
const orders = ["forward", "reverse"];
const suites = {
  synthetic: new Map([
    ["The quick brown fox jumps over the lazy dog. ", "ascii"],
    ["Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. ", "mixed"],
    ["𐐷🎵🚀𠮷𝄞", "𐐷🎵🚀𠮷𝄞"],
    ["a🎵é中𐐷b🚀ø好𝄞", "a🎵é中𐐷b🚀ø好𝄞"],
  ].map(([seed, name]) => [name, [seed, Buffer.from(seed.repeat(1024))]])),
  documents: new Map(["canada", "citm_catalog", "twitter"].map(name =>
    [name, [name, readFileSync(join(payloads, name + ".min.json"))]])),
  late: new Map([...lateRuns].map(([name, text]) => [name, [name, Buffer.from(text)]])),
};
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const moduleHash = (arch, engine, profile) =>
  sha(readFileSync(join(modules, arch + "-" + engine, profile + ".wasm")));
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const rate = (bytes, calls, clock, a, b) => bytes * calls * clock / (1048576 * Math.sqrt(a * b));
function rows(stem) {
  const path = join(receipts, stem + ".jsonl");
  let data;
  try {
    data = readFileSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    data = gunzipSync(readFileSync(path + ".gz"));
  }
  return data.toString("utf8").trim().split("\n").map(JSON.parse);
}
const emit = result => console.log(JSON.stringify(result));

for (const arch of architectures) {
  for (const [engine, name] of [["v8", "V8"], ["jsc", "JavaScriptCore"]]) {
    for (const profile of profiles) for (const [suite, inputs] of Object.entries(suites)) {
      const hashes = ["fused", profile].map(build => moduleHash(arch, engine, build));
      const tables = orders.map(order => rows([arch, engine, profile, suite, order].join("-")));
      assert.ok(tables.every(table => table.length === inputs.size));
      for (const [input, [seed, bytes]] of inputs) {
        const calls = suite === "documents" ? Math.ceil(16777216 / bytes.length) : 128;
        const [a, b] = tables.map((table, i) => {
          const row = table.find(row => row.seed === seed);
          assert.equal(row.engine, name);
          assert.equal(row.arch, arch);
          assert.equal(row.inputSha256, sha(bytes));
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.decode, true);
          assert.deepEqual(row.moduleSha256, i ? hashes.toReversed() : hashes);
          assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
          return row;
        });
        const throughput = slot => rate(bytes.length, calls, 1000,
          median(a.samples.map(sample => sample[slot])), median(b.samples.map(sample => sample[1 - slot])));
        emit({ arch, engine, profile, input, baseline: throughput(0), rate: throughput(1),
          paired: Math.sqrt(a.median / b.median) });
      }
    }
  }

  const engine = "wago";
  const inputs = new Map(Object.values(suites).flatMap(suite => [...suite]));
  const tables = orders.map(order => {
    const data = rows([arch, engine, order].join("-"));
    assert.equal(data.length, inputs.size * (profiles.length + 1));
    const table = new Map();
    for (const row of data) {
      assert.ok(row.variant === "fused" || profiles.includes(row.variant));
      const [, bytes] = inputs.get(row.input);
      assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
      assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.order, order);
      assert.equal(row.inputBytes, bytes.length);
      assert.equal(row.inputSha256, sha(bytes));
      assert.equal(row.calls, Math.ceil(16777216 / bytes.length));
      assert.equal(row.moduleSha256, moduleHash(arch, engine, row.variant));
      assert.equal(row.medianNS, median(row.samplesNS));
      table.set(row.input + "/" + row.variant, row);
    }
    assert.equal(table.size, data.length);
    return table;
  });
  for (const input of inputs.keys()) {
    const throughput = profile => {
      const [a, b] = tables.map(table => table.get(input + "/" + profile));
      return rate(a.inputBytes, a.calls, 1e9, a.medianNS, b.medianNS);
    };
    const baseline = throughput("fused");
    for (const profile of profiles) {
      const result = throughput(profile);
      emit({ arch, engine, profile, input, baseline, rate: result, paired: result / baseline });
    }
  }
}
