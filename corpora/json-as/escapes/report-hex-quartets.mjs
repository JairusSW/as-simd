import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const arch = process.argv[2] ?? process.arch;
const root = process.argv[3] ?? "build/hex-quartets";
const dir = `${root}/${arch}`;
const profiles = ["prior", "default"];
const engines = { v8: "V8", jsc: "JavaScriptCore", wago: "Wago" };
const kernels = ["validateHex4", "decodeHex4"];
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const read = name => readFileSync(`${dir}/results/${name}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
const payload = digest(`${root}/check/hex-utf16.bin`);
const median = (samples, expected = 9) => {
  assert.equal(samples.length, expected);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.toSorted((a, b) => a - b)[expected >> 1];
};
function emit(engine, fixture, kernel, prior, automatic) {
  console.log(JSON.stringify({ arch, engine, fixture, kernel, priorMiBps: prior, automaticMiBps: automatic,
    speedup: automatic / prior }));
}

for (const [name, engine] of Object.entries(engines)) {
  const receipts = ["forward", "reverse"].map(order => read(`${name}-${order}`));
  const hashes = profiles.map(profile => digest(`${dir}/${name}/${profile}.wasm`));
  for (const kernel of kernels) {
    const rates = profiles.map((profile, i) => {
      const times = receipts.map((rows, j) => {
        const row = rows.find(r => name === "wago" ? r.kernel === kernel && r.name === profile : r.name === kernel);
        assert.equal(row.inputSha256, payload);
        assert.equal(row.arch, name === "wago" && arch === "x64" ? "amd64" : arch);
        if (name === "wago") {
          assert.equal(row.sha256, hashes[i]);
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(row.order, j ? "reverse" : "forward");
          assert.equal(row.size * row.calls, 32 * 1048576);
          assert.equal(row.medianNS, median(row.samplesNS));
          return row.medianNS / 1e6;
        }
        assert.equal(row.engine, engine);
        assert.deepEqual(row.moduleSha256, j ? hashes.toReversed() : hashes);
        assert.equal(row.length * row.callsPerRound, 32 * 1048576);
        return median(row.samples.map(pair => pair[i ^ j]));
      });
      return 32000 / Math.sqrt(times[0] * times[1]);
    });
    emit(engine, "hex-utf16", kernel, ...rates);
  }
}

for (const name of ["v8", "jsc"]) {
  const files = ["prior", "0"].map(profile => `${dir}/json-${name}/${profile}.wasm`);
  try {
    const hashes = files.map(digest);
    for (const row of read(`json-${name}`)) {
      if (row.arch !== undefined) assert.equal(row.arch, arch);
      assert.equal(row.engine, engines[name]);
      assert.deepEqual(row.moduleSha256, hashes);
      assert.deepEqual(row.profiles, ["prior", "0"]);
      const rates = profiles.map((_, i) =>
        row.sourceBytes * row.calls * 1000 / (1048576 * median(row.samples.map(pair => pair[i]), 11)));
      assert.deepEqual(rates, [row.baselineMiBps, row.packedMiBps]);
      emit(row.engine, `json-as-${row.fixture}`, row.method, ...rates);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
