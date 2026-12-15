import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, input, root = `build/three-tap-lanes/${arch}`, mode] = process.argv.slice(2);
assert.ok(["arm64", "x64"].includes(arch) && input);
assert.ok(mode === undefined || mode === "--strided" || (mode === "--jsc-pairs" && arch === "arm64"));
const jscPairs = mode === "--jsc-pairs";
const strided = mode === "--strided";
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = digest(input);
const read = file => readFileSync(join(root, "results", file + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const candidate = jscPairs ? "jsc-pairs" : "roll-lanes-stream4-index";
const controls = jscPairs ? ["plain", "current"] : ["plain", "current", "pairs4"];
const pairs = strided
  ? [["word-control", "word-stream"], ...["hand", "pairs4", "pairs-stream4-index", "roll-lanes-stream4-index", "tree-load4", "word-control"]
    .map(profile => ["plain", profile])]
  : controls.map(profile => [profile, candidate]);
const profiles = [...new Set(pairs.flat())];
const sizes = jscPairs ? [4096, 32768, 65536, 131072, 262144, 1048576] : [65536, 1048576];
const runtimes = jscPairs ? [["jsc", "JavaScriptCore"]] : [["v8", "V8"], ["jsc", "JavaScriptCore"]];
const bufferPhase = strided ? 0 : jscPairs ? read("jsc-current-forward-4096")[0].bufferPhases?.[0] : undefined;
if (jscPairs) assert.ok(Number.isInteger(bufferPhase) && bufferPhase >= 0 && bufferPhase < 64);
const kernels = strided ? ["rgbDilate", "rgbaErode", "stereoMin", "stereoPeak", "rgbaDilate5"] : ["byte", "pcm", "depth"];
const orders = ["forward", "reverse"];
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};

for (const size of sizes) {
  const calls = 4194304 / size;
  const emit = (runtime, kernel, control, candidate, forward, reverse) => {
    const [baselineMiB, candidateMiB] = forward.map((ms, i) => 4000 / Math.sqrt(ms * reverse[i]));
    console.log(JSON.stringify({
      runtime, kernel, size, control, candidate, baselineMiB, candidateMiB,
      speedup: candidateMiB / baselineMiB,
      byOrder: [forward, reverse].map(([before, after]) => before / after),
      ...bufferPhase !== undefined && runtime !== "Wago" && { bufferPhase },
    }));
  };
  for (const [engine, runtime] of runtimes) {
    for (const names of pairs) {
      const [control, candidate] = names;
      const hashes = names.map(name => digest(join(root, engine, name + ".wasm")));
      const comparisons = orders.map((order, index) => {
        const comparison = strided ? names.join("-") : control;
        const rows = read(`${engine}-${comparison}-${order}-${size}`);
        assert.deepEqual(rows.map(row => row.name).sort(), kernels.slice().sort());
        return new Map(rows.map(row => {
          assert.equal(row.arch, arch);
          assert.equal(row.engine, runtime);
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          if (bufferPhase !== undefined) assert.deepEqual(row.bufferPhases, [bufferPhase, bufferPhase]);
          assert.deepEqual(row.moduleSha256, index ? hashes.toReversed() : hashes);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          return [row.name, [0, 1].map(i => median(row.samples.map(sample => sample[i ^ index])))];
        }));
      });
      for (const kernel of kernels)
        emit(runtime, kernel, control, candidate, ...comparisons.map(order => order.get(kernel)));
    }
  }
  if (jscPairs) continue;
  const wago = orders.map(order => {
    const rows = read(`wago-${order}-${size}`);
    const expected = profiles.flatMap(name => kernels.map(kernel => `${name}:${kernel}`));
    assert.deepEqual(rows.map(row => `${row.name}:${row.kernel}`).sort(), expected.sort());
    return new Map(rows.map(row => {
      assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
      assert.equal(row.order, order);
      assert.equal(row.size, size);
      assert.equal(row.calls, calls);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.sha256, digest(join(root, "wago", row.name + ".wasm")));
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.medianNS, median(row.samplesNS));
      return [`${row.name}:${row.kernel}`, row.medianNS / 1e6];
    }));
  });
  for (const [control, candidate] of pairs) for (const kernel of kernels)
    emit("Wago", kernel, control, candidate, ...wago.map(order =>
      [control, candidate].map(name => order.get(`${name}:${kernel}`))));
}
