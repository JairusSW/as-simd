import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [input, results = "corpora/map-fanout/results", mode] = process.argv.slice(2);
assert.ok(mode === undefined ||
  ["--direct", "--preset", "--join", "--diamond", "--statistics", "--fingerprint", "--fingerprint-sources",
    "--fingerprint-pipeline", "--fingerprint-helpers", "--fingerprint-float", "--fingerprint-fallback", "--fingerprint-lanes", "--fingerprint-fused",
    "--fingerprint-scratch", "--fingerprint-three-channel"].includes(mode));
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(input);
const sharedSources = mode === "--fingerprint-sources";
const pipeline = mode === "--fingerprint-pipeline";
const helpers = mode === "--fingerprint-helpers";
const fallback = mode === "--fingerprint-fallback";
const floatLanes = mode === "--fingerprint-lanes";
const floatFused = mode === "--fingerprint-fused";
const floatScratch = mode === "--fingerprint-scratch";
const threeChannel = mode === "--fingerprint-three-channel";
const floating = mode === "--fingerprint-float" || fallback || floatLanes || floatFused || floatScratch;
const fingerprint = mode === "--fingerprint" || sharedSources || pipeline || helpers || floating || threeChannel;
const diamond = mode === "--diamond";
const joined = mode === "--join" || diamond;
const statistics = mode === "--statistics";
const extended = joined || statistics;
const profiles = helpers ? ["plain", "prior", "packed"] : threeChannel
  ? ["plain", "hand", "control", "index", "vector", "default"]
  : floatScratch
  ? ["plain", "hand", "fused", "local", "fp", "private"]
  : floatFused
  ? ["plain", "hand", "lanes", "fused"]
  : floatLanes
  ? ["plain", "hand", "auto", "lanes"]
  : fallback
  ? ["plain", "direct", "hand", "default", "words", "inline", "auto"]
  : floating
  ? ["plain", "direct", "hand", "default", "grouped", "extract", "pipeline-index", "pipeline-vector", "pipeline-shared", "pipeline-first"]
  : pipeline
  ? ["plain", "hand-words", "previous", "default", "words", "words-index", "pipeline2", "pipeline4", "pipeline-index"]
  : sharedSources
  ? ["plain", "hand-words", "hand-gather", "grouped", "words", "word-pack", "word-extract", "word-gather"]
  : fingerprint
  ? ["plain", "hand4", "hand-words", "grouped", "words2", "words", "word-pack"]
  : extended
  ? ["plain", "control", "hand4", joined ? "interleaved" : "packed", "default"]
  : mode === "--preset"
  ? ["plain", "hand4", "default"]
  : ["plain", "control", "hand", "hand4", "hand-mixed", "interleaved", "grouped", "mixed", "extract"];
const kernels = threeChannel
  ? ["threeChannelFingerprint"]
  : floating
  ? ["signalFingerprint"]
  : fingerprint
  ? ["previewFingerprint", "mixFingerprint"]
  : diamond
  ? ["stereoClippingBands", "frameExposureBand"]
  : joined
  ? ["stereoLevelMix", "frameHighlightChanges"]
  : statistics
  ? ["pcmMixStatistics", "lumaBlendStatistics"]
  : ["exposureAndHighlights", "mixAndResidual", "gainAndConjugate"];
const read = file => {
  const bytes = readFileSync(join(results, file));
  return (file.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString().trim().split("\n").map(JSON.parse);
};
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
let pairs = 0;
for (const file of readdirSync(results)) {
  const match = /^(arm64|x64)-(v8|jsc|wago)(?:-([a-z0-9-]+))?-forward-(\d+)\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  const [, arch, engine, comparison, size] = match;
  const bytes = Number(size);
  const roundBytes = fallback || floatLanes || floatFused || floatScratch || threeChannel ? 8388608 :
    mode && !extended && !fingerprint && engine !== "wago" && bytes < 1024 ? 4194304 : 33554432;
  const calls = Math.max(1, Math.floor(roundBytes / bytes));
  const inputMiB = calls * bytes / 1048576;
  const modules = fingerprint ? process.env.AS_SIMD_FINGERPRINT_MODULES ??
    (helpers ? "build/map-fanout/fingerprint-helpers" : threeChannel ? "build/map-fanout/three-channel" :
      floatScratch ? "build/map-fanout/float-fingerprint/float-scratch" :
      floatFused ? "build/map-fanout/float-fingerprint/float-fused" :
      floatLanes ? "build/map-fanout/float-fingerprint/float-lanes" :
      fallback ? "build/map-fanout/float-fingerprint/fallback" :
      floating ? "build/map-fanout/float-fingerprint" : pipeline ? "build/map-fanout/fingerprint-pipeline" :
      sharedSources ? "build/map-fanout/fingerprint-sources" : "build/map-fanout/fingerprint") :
    process.env.AS_SIMD_FANOUT_MODULES ?? "build/map-fanout";
  const moduleHash = profile => hash(join(modules, arch + "-" + engine, profile + ".wasm"));
  const orders = [file, file.replace("-forward-", "-reverse-")].map(read);
  pairs++;
  if (engine === "wago") {
    const orderNames = ["forward", "reverse"];
    assert.equal(comparison, undefined);
    assert.ok(orders.every(rows => rows.length === kernels.length * profiles.length));
    for (const name of kernels) {
      const rates = {};
      for (const profile of profiles) {
        const times = orders.map((rows, i) => {
          const [row, ...duplicates] = rows.filter(r => r.kernel === name && r.name === profile);
          assert.equal(duplicates.length, 0);
          assert.equal(row.sha256, moduleHash(profile));
          assert.equal(row.wagoRevision,
            process.env.WAGO_STREAM_REVISION ?? "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
          assert.equal(row.order, orderNames[i]);
          assert.equal(row.size, bytes);
          assert.equal(row.calls, calls);
          assert.equal(row.outputAlias, process.env.AS_SIMD_OUTPUT_ALIAS);
          assert.equal(row.medianNS, median(row.samplesNS));
          return row.medianNS;
        });
        rates[profile] = inputMiB * 1e9 / Math.sqrt(times[0] * times[1]);
      }
      for (const profile of profiles.slice(1))
        console.log(JSON.stringify({ arch, engine, bytes, name, profile, plain: rates.plain, rate: rates[profile] }));
    }
    continue;
  }
  const direct = !!mode;
  let base = "plain";
  let profile = comparison;
  if (fingerprint) {
    [base, profile] = comparison.split("-to-");
    if (pipeline) {
      assert.equal(base, "pipeline-index");
      assert.equal(profile, "pipeline-vector");
    } else {
      const recognized = name => profiles.includes(name) || name === "default";
      assert.ok((recognized(base) || (sharedSources && base === "previous")) && recognized(profile));
    }
  } else if (direct) {
    assert.ok(base === comparison || comparison === "hand4" ||
      (extended && comparison !== "default" && profiles.includes(comparison)));
    base = comparison;
    profile = mode === "--preset" || extended ? "default" : "grouped";
  } else {
    assert.ok(profiles.slice(1).includes(comparison));
  }
  const pair = [base, profile].map(moduleHash);
  assert.ok(orders.every(rows => rows.length === kernels.length));
  for (const name of kernels) {
    const rows = orders.map(rows => {
      const [row, ...duplicates] = rows.filter(r => r.name === name);
      assert.equal(duplicates.length, 0);
      return row;
    });
    for (const [row, expected] of [[rows[0], pair], [rows[1], pair.toReversed()]]) {
      assert.equal(row.arch, arch);
      assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
      assert.equal(row.length, bytes);
      assert.equal(row.callsPerRound, calls);
      assert.equal(row.outputAlias, process.env.AS_SIMD_OUTPUT_ALIAS);
      assert.equal(row.inputSha256, inputHash);
      assert.deepEqual(row.moduleSha256, expected);
      assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
    }
    const [baseline, rate] = [0, 1].map(i =>
      inputMiB * 1000 / Math.sqrt(median(rows[0].samples.map(sample => sample[i])) *
        median(rows[1].samples.map(sample => sample[1 - i]))));
    console.log(JSON.stringify(direct
      ? { arch, engine, bytes, name, profile, base, baseline, rate }
      : { arch, engine, bytes, name, profile, plain: baseline, rate }));
  }
}
assert.ok(pairs, "No benchmark pairs found");
