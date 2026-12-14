import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [receipts, spacePair] = process.argv.slice(2);
assert.ok(receipts);
const root = process.env.AS_SIMD_CLASSIC_DIR ?? "build/json-classic";
const wagoRevision = process.env.AS_SIMD_CLASSIC_WAGO_REVISION ?? "227dfd64ddb3760ae8547eb69a27da38c6cd8676";
const engines = (process.env.AS_SIMD_CLASSIC_ENGINES ?? "v8 jsc wago").trim().split(/\s+/);
const matched = process.env.AS_SIMD_CLASSIC_MATCHED === "1";
if (spacePair) assert.ok(["native-0", "native-mask", "native-word", "0-mask", "0-word"].includes(spacePair), spacePair);
assert.ok(engines.every(engine => ["v8", "jsc", "wago"].includes(engine)) && new Set(engines).size === engines.length);
const railIRDisabled = process.env.WAGO_RAILIR_DISABLE === "1";
const arm64X8PinDisabled = process.env.WAGO_ARM64_NO_X8PIN === "1";
const codegen = railIRDisabled || arm64X8PinDisabled ? { railIRDisabled, arm64X8PinDisabled } : undefined;
const upstream = join(root, "upstream");
const { corpora } = JSON.parse(readFileSync(join(upstream, "bench/simdjson/workloads.json"), "utf8"));
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const read = (fixture, engine, order) => {
  const pair = spacePair && engine !== "wago" ? `-${spacePair}` : "";
  const path = join(receipts, `${fixture}-${engine}${pair}-${order}.jsonl`);
  const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
  return bytes.toString("utf8").trim().split("\n").map(JSON.parse);
};
for (const { name, layouts } of corpora) {
  if (spacePair && !["twitter", "canada", "poet"].includes(name)) continue;
  for (const layout of layouts) {
    const fixture = name + "." + layout;
    const input = join(upstream, "assembly/__benches__/payloads", fixture + ".json");
    const bytes = readFileSync(input).length;
    const inputSha256 = digest(input);
    for (const engine of engines) {
      const profiles = spacePair ? spacePair.split("-").map(mode => mode === "native" ? mode : `space-${mode}-${engine}`) :
        [matched ? "control-" + engine : "native", "classic-" + engine];
      const modules = profiles.map(profile => digest(join(root, "models", name + "-" + profile + ".wasm")));
      if (engine === "wago" && ["forward", "reverse"].some(order =>
        existsSync(join(receipts, `${fixture}-wago-${order}.error`)))) {
        console.error(`Wago failed on ${fixture}. See the archived error.`);
        continue;
      }
      const captures = ["forward", "reverse"].map(order => read(fixture, engine, order));
      for (const rows of captures) assert.equal(rows.length, engine === "wago" ? (spacePair ? 12 : 6) : 3);
      for (const phase of ["parse", "serialize", "validate"]) {
        let calls;
        let arch;
        const times = captures.map((capture, index) => {
          const rows = capture.filter(row => row.phase === phase &&
            (!spacePair || engine !== "wago" || profiles.includes(row.profile)));
          for (const row of rows) {
            assert.equal(row.inputSha256, inputSha256);
            calls ??= row.calls;
            arch ??= row.arch;
            assert.equal(row.arch, arch);
            assert.equal(row.calls, calls);
          }
          const order = index === 0 ? "forward" : "reverse";
          if (engine === "wago") {
            assert.equal(rows.length, 2);
            return profiles.map((profile, i) => {
              const row = rows.find(value => value.profile === profile);
              assert.equal(row.order, order);
              assert.equal(row.model, name);
              assert.equal(row.length, bytes);
              assert.equal(row.engine, "Wago");
              assert.equal(row.revision, wagoRevision);
              assert.deepEqual(row.codegen, codegen);
              assert.equal(row.moduleSha256, modules[i]);
              assert.equal(row.medianNS, median(row.samplesNS));
              return row.medianNS * 1e-6;
            });
          }
          assert.equal(rows.length, 1);
          const [row] = rows;
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.deepEqual(row.moduleSha256, index ? modules.toReversed() : modules);
          return [index, 1 - index].map(i => median(row.samples.map(times => times[i])));
        });
        const [main, candidate] = [0, 1].map(i => calls * bytes * 1000 / (1048576 * Math.sqrt(times[0][i] * times[1][i])));
        console.log(JSON.stringify({ arch, engine, fixture, phase, main, candidate, speedup: candidate / main,
          ...(matched || spacePair ? { baselineProfile: profiles[0] } : {}),
          ...(spacePair ? { candidateProfile: profiles[1] } : {}),
          identical: modules[0] === modules[1], ...(engine === "wago" && codegen ? { codegen } : {}) }));
      }
    }
  }
}
