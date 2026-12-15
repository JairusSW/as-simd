import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [arch, receipts] = process.argv.slice(2);
const root = process.env.JSON_PACKED_ROOT ?? "build/json-packed-strings";
const payloads = join(root, "upstream/assembly/__benches__/payloads");
const hash = data => createHash("sha256").update(data).digest("hex");
const median = data => {
  assert.equal(data.length, 9);
  assert.ok(data.every(value => Number.isFinite(value) && value > 0));
  return data.toSorted((a, b) => a - b)[4];
};
function rows(name) {
  const file = join(receipts, name + ".jsonl");
  const data = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + ".gz"));
  return data.toString("utf8").trim().split("\n").map(JSON.parse);
}
const profiles = process.env.JSON_PACKED_PROFILES
  ? ["control", ...process.env.JSON_PACKED_PROFILES.trim().split(/\s+/)] : ["plain", "control", "gp", "simd", "both"];
const measure = process.env.JSON_MEASURE ?? "both";
const models = (process.env.JSON_PACKED_MODELS ?? "canada citm_catalog twitter").trim();
const modelOnly = process.env.JSON_PACKED_SERIALIZE_ONLY === "1";
const wagoModels = (process.env.JSON_WAGO_MODELS ?? models).trim().split(/\s+/);
const wagoProfiles = (process.env.JSON_WAGO_PROFILES ?? "plain control gp simd both").trim().split(/\s+/);
const codegen = {
  railIRDisabled: process.env.WAGO_RAILIR_DISABLE === "1",
  arm64X8PinDisabled: process.env.WAGO_ARM64_NO_X8PIN === "1",
};
assert.ok(wagoProfiles.includes("control"));
const moduleHash = (engine, model, profile) => hash(readFileSync(join(root, arch, engine,
  model + "-" + profile + ".wasm")));

function emit(engine, model, phase, profile, control, rate, sameModule) {
  console.log(JSON.stringify({ arch, engine, model, phase, profile, control, rate,
    ...(modelOnly && { sameModule }) }));
}
for (const model of [...models.split(/\s+/), ...(modelOnly ? [] : ["raw"])]) {
  const payload = readFileSync(join(payloads, (model === "raw" ? "twitter" : model) + ".min.json"));
  const inputSha256 = hash(payload);
  const modelCalls = Math.max(2, Math.min(32, Math.ceil(4194304 / Buffer.byteLength(payload.toString("utf8"), "utf16le"))));
  const directions = ["forward", "reverse"];
  if (measure !== "js" && wagoModels.includes(model)) {
    const inputs = directions.map(order => rows("wago-" + model + "-" + order));
    const rates = Object.fromEntries(wagoProfiles.map(profile => {
      const samples = inputs.map((input, i) => {
        assert.deepEqual(input.map(row => row.profile).sort(), wagoProfiles.toSorted());
        const row = input.find(row => row.profile === profile);
        assert.equal(row.engine, "Wago");
        assert.equal(row.order, directions[i]);
        assert.equal(row.phase, "serialize");
        assert.equal(row.revision, process.env.JSON_WAGO_REVISION ?? "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        if (codegen.railIRDisabled || codegen.arm64X8PinDisabled) assert.deepEqual(row.codegen, codegen);
        assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
        assert.equal(row.model, model);
        assert.equal(row.inputSha256, inputSha256);
        assert.equal(row.moduleSha256, moduleHash("wago", model, profile));
        assert.equal(row.calls, modelCalls);
        assert.equal(row.length, payload.length);
        assert.equal(row.medianNS, median(row.samplesNS));
        return row.medianNS;
      });
      return [profile, modelCalls * payload.length * 1e9 / (1048576 * Math.sqrt(samples[0] * samples[1]))];
    }));
    for (const [profile, rate] of Object.entries(rates))
      emit("wago", model, "serialize", profile, rates.control, rate,
        moduleHash("wago", model, "control") === moduleHash("wago", model, profile));
  }
  if (measure === "wago") continue;
  for (const engine of ["v8", "jsc"]) {
    for (const profile of profiles.filter(profile => profile !== "control")) {
      const series = directions.map(order => rows([engine, model, profile, order].join("-")));
      for (const phase of model === "raw" ? ["short"] : modelOnly ? ["serialize"] : ["parse", "serialize"]) {
        const modules = profile.endsWith("-plain") ? [moduleHash(engine, model, "plain"), moduleHash(engine, model, profile.slice(0, -6))] :
          [moduleHash(engine, model, "control"), moduleHash(engine, model, profile)];
        const data = series.map((group, i) => {
          if (modelOnly) assert.equal(group.length, 1);
          const row = group.find(item => item.phase === phase);
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(row.arch, arch);
          assert.equal(row.inputSha256, inputSha256);
          assert.deepEqual(row.moduleSha256, i ? modules.toReversed() : modules);
          assert.equal(row.calls, model === "raw" ? Math.max(1, Math.floor(4194304 / row.size)) : modelCalls);
          assert.ok(model !== "raw" || row.strings > 0);
          return row;
        });
        const size = model === "raw" ? data[0].size : payload.length;
        if (model === "raw") assert.equal(data[1].size, size);
        const rates = [0, 1].map(i => size * data[0].calls * 1000 /
          (1048576 * Math.sqrt(median(data[0].samples.map(row => row[i])) *
            median(data[1].samples.map(row => row[1 - i])))));
        emit(engine, model, phase, profile, ...rates, modules[0] === modules[1]);
      }
    }
  }
}
