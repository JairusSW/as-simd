import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [target, fixture, directory, profileSet = "full"] = process.argv.slice(2);
const input = readFileSync(fixture);
const size = (input.length - 16) / 2;
const calls = Math.floor(4194304 / size);
const mixed = profileSet === "sampled-mixed";
const autoMixed = profileSet === "sampled-auto-mixed";
const adaptive = profileSet === "sampled-adaptive";
const sparseSelected = profileSet === "sparse-fields-selected";
const sparseTrimmed = profileSet === "sparse-fields-trimmed";
const sparseTrim32 = profileSet === "sparse-fields-trim32";
const sparseCandidates = profileSet === "sparse-fields-candidates";
const sparse = profileSet === "sparse-fields" || sparseSelected || sparseTrimmed || sparseTrim32 || sparseCandidates;
const sampled = mixed || autoMixed || adaptive || profileSet === "sampled" || profileSet === "sampled-helpers";
const kernels = sparse ? ["recordId", "statusFlags", "idAndType"] :
  sampled ? ["alpha", "depth", "timestamp", "codeUnitPage"] :
  ["bytes", "words", "pixels", "ids", "surrogateGroups"];
const controls = sparseSelected ? ["plain", "shipping"] :
  sparseCandidates ? ["plain", "shipping", "hand", "mixed8"] : sparseTrim32 ? ["plain", "words8", "hand", "trim8"] :
  sparseTrimmed ? ["plain", "words8", "hand"] :
  sparse ? ["plain", "narrow8", "mixed8"] :
  adaptive ? ["plain", "native-auto", "swar-auto", "mixed8", "shuffle4", "narrow8"] :
  autoMixed ? ["plain", "native-auto", "swar-auto", "mixed4", "words8"] :
  mixed ? ["plain", "native-auto", "swar-auto", "vector4", "gp4"] :
  sampled ? ["plain", "control", "hand", "native-auto"] : ["plain", "direct", "control", "hand"];
const selected = sparseSelected ? "selected" : sparseTrim32 || sparseCandidates ? "trim32" :
  sparseTrimmed ? "trim8" : sparse ? "words8" :
  adaptive ? "field-adaptive" : autoMixed ? "mixed8" : mixed ? "mixed4" : "auto";
const profiles = [...controls, selected];
const comparisons = controls.map(baseline => ({ baseline, candidate: selected, capture: baseline }));
if (sampled && !mixed && !autoMixed && !adaptive)
  comparisons.push({ baseline: "plain", candidate: "native-auto", capture: "native-plain" });
if (autoMixed || adaptive) {
  const candidate = adaptive ? "shuffle4" : "words8";
  // Keep the filename used by the recorded words8 comparison replayable.
  const capture = adaptive ? "native-shuffle4" : "native-words";
  comparisons.push({ baseline: "native-auto", candidate, capture });
}
if (adaptive) comparisons.push({ baseline: "narrow8", candidate: "mixed8", capture: "mixed-narrow8" });
if (sparseCandidates) comparisons.push({ baseline: "shipping", candidate: "mixed8", capture: "shipping-mixed8" });
const orders = ["forward", "reverse"];
const hash = data => createHash("sha256").update(data).digest("hex");
const read = name => readFileSync(join(directory, `${name}.jsonl`), "utf8").trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(ms => Number.isFinite(ms) && ms > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const rate = times => size * calls * 1000 / (1048576 * Math.sqrt(times[0] * times[1]));
const provenance = (engine, row, arch, length, count) => {
  assert.equal(row.arch, engine === "wago" && target === "x64" ? "amd64" : arch);
  assert.equal(row.inputSha256, hash(input));
  assert.equal(length, size);
  assert.equal(count, calls);
};
const moduleRoot = process.env.AS_SIMD_EQUALITY_MODULES ?? "build/corpora/vector-equality";
const engines = (process.env.AS_SIMD_EQUALITY_ENGINES ?? "v8 jsc wago").trim().split(/\s+/);
assert.ok(engines.every(engine => ["v8", "jsc", "wago"].includes(engine)));
for (const engine of engines) {
  const modules = join(moduleRoot, `${profileSet}-${target}-${engine}`);
  const hashes = Object.fromEntries(profiles.map(profile => [profile, hash(readFileSync(join(modules, profile + ".wasm")))]));
  const wago = engine === "wago" ? orders.map(order => {
    const rows = read(`wago-${order}`);
    assert.equal(rows.length, kernels.length * profiles.length);
    return rows.map(row => {
      provenance(engine, row, target, row.size, row.calls);
      assert.equal(row.order, order);
      assert.equal(row.sha256, hashes[row.name]);
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.medianNS, median(row.samplesNS));
      return row;
    });
  }) : undefined;
  for (const { baseline, candidate, capture } of comparisons) {
    const js = wago ? undefined : orders.map((order, index) => {
      const rows = read(`${engine}-${capture}-${order}`);
      assert.equal(rows.length, kernels.length);
      return rows.map(row => {
        provenance(engine, row, target, row.length, row.callsPerRound);
        const order = index === 0 ? [baseline, candidate] : [candidate, baseline];
        assert.deepEqual(row.moduleSha256, order.map(name => hashes[name]));
        for (const pair of row.samples) assert.equal(pair.length, 2);
        assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
        return row;
      });
    });
    for (const kernel of kernels) {
      const times = [baseline, candidate].map((name, profileIndex) => wago
        ? wago.map(rows => {
          const matches = rows.filter(row => row.kernel === kernel && row.name === name);
          assert.equal(matches.length, 1);
          return matches[0].medianNS / 1e6;
        })
        : js.map((rows, order) => {
          const matches = rows.filter(row => row.name === kernel);
          assert.equal(matches.length, 1);
          return median(matches[0].samples.map(pair => pair[profileIndex ^ order]));
        }));
      const baselineMiBs = rate(times[0]), autoMiBs = rate(times[1]);
      console.log(JSON.stringify({ engine, size, kernel, baseline, baselineMiBs, autoMiBs,
        speedup: autoMiBs / baselineMiBs, ...(sampled || sparse) && { candidate } }));
    }
  }
}
