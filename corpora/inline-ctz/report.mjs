import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [receipts] = process.argv.slice(2);
assert.ok(receipts);
const width = process.env.AS_SIMD_CTZ_WIDTH ?? "64";
assert.ok(width === "32" || width === "64");
const candidate = process.env.AS_SIMD_CTZ_PROFILE ?? "1";
assert.ok(candidate === "1" || (width === "32" && candidate === "halfword"));
const root = width === "32" ? "build/inline-ctz32" : "build/inline-ctz";
const classic = process.env.AS_SIMD_CLASSIC_DIR ?? "build/json-classic";
const inputs = join(classic, "upstream/assembly/__benches__/payloads");
const classicFixtures = ["canada.min", "canada.pretty", "twitter.min", "citm_catalog.min"];
const digitFixtures = ["canada", "canada_pretty", "long_numbers", "mixed_numbers", "poet", "twitter"];
const files = [...(candidate === "1" ? ["utf-seeds", "utf-documents"] : []), ...classicFixtures.map(x => `classic-${x}`),
  ...digitFixtures.map(x => `digits-${x}`)];
const orders = ["forward", "reverse"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const geometric = (a, b) => Math.sqrt(a * b);
const read = name => readFileSync(join(receipts, name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(x => Number.isFinite(x) && x > 0));
  return samples.toSorted((a, b) => a - b)[4];
}

if (width === "32" && candidate === "1") {
  const hashes = [0, 1].map(mode => hash(readFileSync(join(root, `match-${mode}.wasm`))));
  function middle(samples) {
    assert.equal(samples.length, 12);
    assert.ok(samples.every(x => Number.isFinite(x) && x > 0));
    const sorted = samples.toSorted((a, b) => a - b);
    return (sorted[5] + sorted[6]) / 2;
  }
  for (const tier of ["default", "turbofan"]) {
    const [forward, reverse] = orders.map(order => read(`match-${tier}-${order}`));
    assert.equal(forward.length, 18);
    assert.equal(reverse.length, 18);
    for (const [i, first] of forward.entries()) {
      const { length, hit, name } = first;
      const scanned = hit < 0 ? length : hit + 16;
      const calls = Math.min(100000, Math.ceil(16777216 / scanned));
      const observations = [first, reverse[i]].map((row, order) => {
        assert.equal(row.arch, "arm64");
        assert.equal(row.runtimeFlags.includes("--no-liftoff"), tier === "turbofan");
        assert.equal(row.name, name);
        assert.equal(row.length, length);
        assert.equal(row.hit, hit);
        assert.equal(row.rounds, calls);
        assert.deepEqual(row.moduleSha256, order ? hashes.toReversed() : hashes);
        const ratio = middle(row.samples.map(([a, b]) => a / b));
        assert.equal(row.median, ratio);
        const rates = [order, 1 - order].map(j =>
          scanned * calls * 1000 / (1048576 * middle(row.samples.map(pair => pair[j]))));
        return { rates, ratio: order ? 1 / ratio : ratio };
      });
      const [controlMiBps, inlineMiBps] = [0, 1].map(j => geometric(...observations.map(row => row.rates[j])));
      const pairedRatios = observations.map(row => row.ratio);
      console.log(JSON.stringify({ suite: "match", name, tier, length, hit, controlMiBps, inlineMiBps,
        pairedRatio: geometric(...pairedRatios), pairedRatios }));
    }
  }
}
for (const file of files) {
  const [suite, fixture] = file.split(/-(.*)/);
  const family = suite === "classic" ? fixture.split(".")[0] : suite;
  const hashes = ["0", candidate].map(mode => hash(readFileSync(join(root, `${family}-${mode}.wasm`))));
  const captures = orders.map(order => read(`${file}-${order}`));
  assert.equal(captures[0].length, suite === "utf" ? (fixture === "documents" ? 6 : 14) : suite === "classic" ? 3 : 1);
  assert.equal(captures[0].length, captures[1].length);
  if (suite === "classic") assert.deepEqual(captures[0].map(row => row.phase), ["parse", "serialize", "validate"]);
  for (const [i, forward] of captures[0].entries()) {
    let input, calls, phase;
    if (suite === "utf") {
      const text = fixture === "documents"
        ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(join(inputs, forward.payload + ".min.json")))
        : forward.seed.repeat(1024);
      input = Buffer.from(text, forward.decode ? "utf8" : "utf16le");
      calls = fixture === "documents" ? Math.ceil(16777216 / input.length) : 128;
      phase = forward.decode ? "decode" : "encode";
    } else if (suite === "digits") {
      input = readFileSync(`build/json-digits/input/${fixture}.utf16le`);
      calls = Math.floor(16777216 / input.length);
      phase = "scan";
    } else {
      input = readFileSync(join(inputs, fixture + ".json"));
      const inputBytes = input.toString("utf8").length * 2;
      calls = Math.max(2, Math.min(32, Math.ceil(4194304 / inputBytes)));
      phase = forward.phase;
    }
    const observations = captures.map((rows, order) => {
      const row = rows[i];
      assert.equal(row.arch, "arm64");
      assert.equal(row.engine, "V8");
      assert.equal(row.callsPerRound ?? row.calls, calls);
      assert.equal(row.inputSha256, hash(input));
      assert.equal(row.seed, forward.seed);
      assert.equal(row.payload, forward.payload);
      assert.equal(row.decode, forward.decode);
      assert.equal(row.phase, forward.phase);
      assert.deepEqual(row.moduleSha256, order ? hashes.toReversed() : hashes);
      const ratio = median(row.samples.map(([a, b]) => a / b));
      if (row.median !== undefined) assert.equal(ratio, row.median);
      const rates = [order, 1 - order].map(j =>
        input.length * calls * 1000 / (1048576 * median(row.samples.map(pair => pair[j]))));
      return { rates, ratio: order ? 1 / ratio : ratio };
    });
    const [controlMiBps, inlineMiBps] = [0, 1].map(j => geometric(...observations.map(row => row.rates[j])));
    const pairedRatios = observations.map(row => row.ratio);
    console.log(JSON.stringify({ suite, input: forward.payload && suite === "utf" ? forward.payload : forward.seed ?? fixture,
      phase, controlMiBps, inlineMiBps, pairedRatio: geometric(...pairedRatios), pairedRatios }));
  }
}
