import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [arch, payload, receipts, engine, ...requestedSize] = process.argv.slice(2);
assert.ok(["v8", "jsc", "wago"].includes(engine));
const phaseText = process.env.AS_SIMD_BUFFER_PHASE;
const roundBytes = Number(process.env.AS_SIMD_COHORT_ROUND_BYTES ?? 33554432);
assert.ok(Number.isSafeInteger(roundBytes) && roundBytes >= 16 && roundBytes <= 1073741824);
const swarRoundText = process.env.AS_SIMD_COHORT_SWAR_ROUND_BYTES;
const swarRoundBytes = Number(swarRoundText ?? roundBytes);
assert.ok(Number.isSafeInteger(swarRoundBytes) && swarRoundBytes >= 16 && swarRoundBytes <= 1073741824);
assert.ok(swarRoundText === undefined || engine !== "wago", "Wago measures all profiles in the same rounds");
const phase = phaseText === undefined ? undefined : Number(phaseText);
assert.ok(phase === undefined || (Number.isInteger(phase) && phase >= 0 && phase < 64 && String(phase) === phaseText));
const skewText = process.env.AS_SIMD_OUTPUT_SKEW;
const skew = skewText === undefined ? undefined : Number(skewText);
assert.ok(skew === undefined || (phase !== undefined && Number.isInteger(skew) &&
  skew >= 0 && skew < (engine === "wago" ? 16 : 4096) && String(skew) === skewText));
const outputPhase = skew === undefined ? undefined : (phase + skew) & 63;
const root = process.env.AS_SIMD_COHORT_DIR ?? "build/current-cohort/" + arch;
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
assert.equal(manifest.arch, arch);
const portable = process.env.AS_SIMD_COHORT_PORTABLE === "1";
const swarOnly = process.env.AS_SIMD_COHORT_SWAR_ONLY === "1";
const optimized = portable ? "portable" : engine;
const profiles = swarOnly ? [] : ["plain", "hand", optimized];
const swar = "swar-" + optimized;
const swarSetting = process.env.AS_SIMD_COHORT_SWAR;
assert.ok(swarSetting === undefined || swarSetting === "0" || swarSetting === "1",
  "AS_SIMD_COHORT_SWAR must be 0 or 1");
const includeSwar = swarOnly ||
  (swarSetting === undefined ? manifest.sha256.polyfill !== undefined : swarSetting === "1");
const directSwar = process.env.AS_SIMD_COHORT_DIRECT_SWAR === "1";
assert.ok(!directSwar || includeSwar && !swarOnly, "direct SWAR comparisons require native and SIMD-free profiles");
if (includeSwar) assert.ok(manifest.sha256.polyfill && manifest.sha256[swar],
  "rebuild with AS_SIMD_COHORT_SWAR=1 to verify the SIMD-free profiles");
if (includeSwar) profiles.push("polyfill", swar);
const extra = process.env.AS_SIMD_COHORT_ALTERNATIVES;
const alternatives = extra === undefined || extra === "" ? [] : extra.split(",");
if (alternatives.length) {
  assert.ok(!swarOnly);
  for (const profile of alternatives) {
    assert.ok(/^[a-z0-9-]+$/.test(profile) && !profile.startsWith("swar-") &&
      !["polyfill", "swar", ...profiles].includes(profile), profile);
    profiles.push(profile);
  }
}
const orders = ["forward", "reverse"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const inputSha256 = hash(readFileSync(payload));
const wasm = Object.fromEntries(profiles.map(profile => {
  const bytes = readFileSync(join(root, profile + ".wasm"));
  assert.equal(hash(bytes), manifest.sha256[profile]);
  return [profile, bytes];
}));
const names = WebAssembly.Module.exports(new WebAssembly.Module(wasm[swarOnly ? "polyfill" : "plain"]))
  .filter(({ kind, name }) => kind === "function" && !name.startsWith("__"))
  .map(({ name }) => name);
assert.equal(names.length, 24);
const stocks = requestedSize.length ? requestedSize : ["65536", "1048576"];
function read(stem) {
  const path = join(receipts, stem + ".jsonl");
  const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
  return bytes.toString().trim().split("\n").map(JSON.parse);
}
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(time => Number.isFinite(time) && time > 0));
  return samples.toSorted((a, b) => a - b)[4];
}
const geo = values => Math.exp(values.reduce((acc, x) => acc + Math.log(x), 0) / values.length);

for (const sizeText of stocks) {
  const size = Number(sizeText);
  const calls = Math.floor(roundBytes / size);
  const swarCalls = Math.floor(swarRoundBytes / size);
  assert.ok(Number.isInteger(size) && size >= 16 && size % 16 === 0 && calls >= 1 && swarCalls >= 1);
  const throughput = (a, b, units, repetitions = calls) => size * repetitions * units / (1048576 * Math.sqrt(a * b));
  let kernels;
  if (engine === "wago") {
    const rows = orders.map(order => read("wago-" + order + "-" + size));
    const runs = rows.map((entries, i) => {
      assert.equal(entries.length, names.length * profiles.length);
      const result = new Map();
      for (const row of entries) {
        assert.equal(row.order, orders[i]);
        assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
        assert.equal(row.inputSha256, inputSha256);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.size, size);
        assert.equal(row.calls, calls);
        assert.equal(row.bufferPhase, phase);
        assert.equal(row.outputPhase, outputPhase);
        assert.ok(profiles.includes(row.name) && names.includes(row.kernel));
        assert.equal(row.sha256, manifest.sha256[row.name]);
        assert.equal(row.medianNS, median(row.samplesNS));
        const key = row.kernel + "/" + row.name;
        assert.ok(!result.has(key));
        result.set(key, row.medianNS);
      }
      return result;
    });
    kernels = names.map(name => {
      const rates = Object.fromEntries(profiles.map(profile => {
        const key = name + "/" + profile;
        return [profile, throughput(runs[0].get(key), runs[1].get(key), 1e9)];
      }));
      if (swarOnly) return { name, polyfill: rates.polyfill, swar: rates[swar],
        swarVsPolyfill: rates[swar] / rates.polyfill };
      return { name, plain: rates.plain, hand: rates.hand, automatic: rates[optimized],
        vsPlain: rates[optimized] / rates.plain, vsHand: rates[optimized] / rates.hand,
        ...(alternatives.length ? { alternatives: Object.fromEntries(alternatives.map(profile => [profile, {
          rate: rates[profile], vsPlain: rates[profile] / rates.plain, vsHand: rates[profile] / rates.hand,
          vsAutomatic: rates[profile] / rates[optimized],
        }])) } : {}),
        ...(includeSwar ? { polyfill: rates.polyfill, swar: rates[swar],
          vsPolyfill: rates[optimized] / rates.polyfill, swarVsPolyfill: rates[swar] / rates.polyfill } : {}),
        ...(directSwar ? { swarVsPlain: rates[swar] / rates.plain, swarVsHand: rates[swar] / rates.hand } : {}) };
    });
  } else {
    const pairs = swarOnly ? ["swar"] : includeSwar ? ["plain", "hand", "polyfill", "swar"] : ["plain", "hand"];
    if (directSwar) pairs.push("swar-plain", "swar-hand");
    pairs.push(...alternatives);
    const swarPair = profile => profile === "swar" || profile.startsWith("swar-");
    const comparisons = Object.fromEntries(pairs.map(profile => [
      profile, orders.map((order, i) => {
        const rows = read([engine, profile, order, size].join("-"));
        assert.deepEqual(rows.map(row => row.name).sort(), names.toSorted());
        const alternative = alternatives.includes(profile);
        const baseline = alternative ? optimized : profile === "swar" ? "polyfill" : swarPair(profile) ? profile.slice(5) : profile;
        const candidate = alternative ? profile : swarPair(profile) ? swar : optimized;
        const hashes = [manifest.sha256[baseline], manifest.sha256[candidate]];
        return new Map(rows.map(row => {
          assert.equal(row.arch, arch);
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(row.inputSha256, inputSha256);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, swarPair(profile) ? swarCalls : calls);
          assert.deepEqual(row.bufferPhases, phase === undefined ? undefined : [phase, phase]);
          assert.equal(row.outputSkew, skew);
          assert.deepEqual(row.outputPhases, skew === undefined ? undefined : [outputPhase, outputPhase]);
          assert.deepEqual(row.moduleSha256, i ? hashes.toReversed() : hashes);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          return [row.name, [0, 1].map(j => median(row.samples.map(sample => sample[i ? 1 - j : j])))];
        }));
      }),
    ]));
    const pair = (profile, name) => {
      const [a, b] = comparisons[profile].map(run => run.get(name));
      return [0, 1].map(i => throughput(a[i], b[i], 1000, swarPair(profile) ? swarCalls : calls));
    };
    kernels = names.map(name => {
      if (swarOnly) {
        const [polyfill, tunedSwar] = pair("swar", name);
        return { name, polyfill, swar: tunedSwar, swarVsPolyfill: tunedSwar / polyfill };
      }
      const [plain, automatic] = pair("plain", name);
      const [hand, handControl] = pair("hand", name);
      const fields = { name, plain, hand, automatic, vsPlain: automatic / plain, vsHand: handControl / hand,
        ...(alternatives.length ? { alternatives: Object.fromEntries(alternatives.map(profile => {
          const [control, rate] = pair(profile, name);
          return [profile, { rate, vsAutomatic: rate / control }];
        })) } : {}) };
      if (!includeSwar) return fields;
      const [polyfill, simdControl] = pair("polyfill", name);
      const [swarControl, tunedSwar] = pair("swar", name);
      const swarFields = { ...fields, polyfill, swar: tunedSwar, vsPolyfill: simdControl / polyfill,
        swarVsPolyfill: tunedSwar / swarControl };
      if (!directSwar) return swarFields;
      const [swarPlainControl, swarPairedPlain] = pair("swar-plain", name);
      const [swarHandControl, swarPairedHand] = pair("swar-hand", name);
      return { ...swarFields, swarPairedPlain, swarPairedHand, swarVsPlain: swarPairedPlain / swarPlainControl,
        swarVsHand: swarPairedHand / swarHandControl };
    });
  }
  const keys = swarOnly ? ["polyfill", "swar", "swarVsPolyfill"] : ["plain", "hand", "automatic", "vsPlain", "vsHand"];
  if (includeSwar && !swarOnly) keys.push("polyfill", "swar", "vsPolyfill", "swarVsPolyfill");
  if (directSwar) keys.push("swarVsPlain", "swarVsHand");
  const summary = Object.fromEntries(keys
    .map(key => [key, geo(kernels.map(row => row[key]))]));
  console.log(JSON.stringify({
    arch, engine, size, commit: manifest.commit, inputSha256, bufferPhase: phase, outputSkew: skew, outputPhase,
    deployment: portable ? "portable" : undefined,
    swarOnly: swarOnly || undefined,
    directSwar: directSwar || undefined,
    roundBytes: process.env.AS_SIMD_COHORT_ROUND_BYTES === undefined ? undefined : roundBytes,
    swarRoundBytes: swarRoundText === undefined ? undefined : swarRoundBytes,
    summary: { ...summary,
      ...(!swarOnly ? {
        at130: kernels.filter(row => row.vsPlain >= 1.3).length,
        at150: kernels.filter(row => row.vsPlain >= 1.5).length,
        atHand: kernels.filter(row => row.vsHand >= 1).length,
      } : {}),
      ...(directSwar ? { swarAt150: kernels.filter(row => row.swarVsPlain >= 1.5).length,
        swarAtHand: kernels.filter(row => row.swarVsHand >= 1).length } : {}) },
    kernels,
  }));
}
