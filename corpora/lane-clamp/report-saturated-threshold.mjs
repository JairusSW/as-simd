import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const gates = process.argv.includes("--gates");
const clips = process.argv.includes("--clips");
const narrow = process.argv.includes("--narrow-masks");
const affine = process.argv.includes("--affine-quantize");
const conditional = process.argv.includes("--conditional");
const maps = process.argv.includes("--maps");
const bias = process.argv.includes("--bias") || maps;
const root = process.argv.slice(2).find(arg => !arg.startsWith("--")) ??
  (conditional ? "build/conditional-gates" : gates ? "build/difference-gates" :
    clips ? "build/clip-gates" : narrow ? "build/narrow-masks" : affine ? "build/quantize-affine" :
    maps ? "build/saturated-bias-map" : bias ? "build/saturated-bias" : "build/saturated-threshold");
const kernels = conditional ? ["lumaGate", "pcmGate", "lumaLocal", "pcmLocal"] :
  gates ? ["lumaIncrease", "signedPixelMatch", "pcmFalling", "depthAtMost"] :
  clips ? ["highlightClip", "shadowClip", "negativeClip", "depthMarker", "exposureRail", "pcmUnclipped"] :
  narrow ? ["lumaHighlights", "pcmFloorMask", "pcmHigherMask", "colorKeyMask"] :
  affine ? ["lumaAffine", "depthAffine", "audioAffine"] :
  bias ? ["exposureBias", "blackLevel", "pcmOffset", "pcmDcRecovery"] :
  ["highlightMask", "shadowMask", "pcmGate", "pcmFloor"];
const profiles = conditional ? ["plain", "swar-control", "swar"] : ["plain", "hand", "native", "swar-control", "swar-hand", "swar"];
const pairs = [["swar-control", "swar-control", "swar"], ["plain-swar", "plain", "swar"]];
if (!conditional) pairs.unshift(["plain-native", "plain", "native"]);
if (maps) {
  profiles.push("swar-one");
  pairs.push(["swar-hand", "swar-hand", "swar"], ["swar-one", "swar-one", "swar"]);
} else if (bias || clips || narrow || affine) {
  profiles.push("control");
  pairs.push(["control-native", "control", "native"], ["hand-native", "hand", "native"]);
}
if (narrow) {
  profiles.push("fold");
  pairs.push(["fold-native", "fold", "native"]);
}
const orders = ["forward", "reverse"];
const sha = file => createHash("sha256").update(readFileSync(`${root}/${file}`)).digest("hex");
const input = sha("input.bin");
const load = file => readFileSync(`${root}/results/${file}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
const roundBytes = 8 * 1024 * 1024;
// The first difference-gate runner used Wago's 32 MiB default. Verify
// the same round size for every Wago record before replaying that capture.
const wagoRoundBytes = gates ? load("wago-forward-65536")[0].calls * 65536 : roundBytes;
assert.ok(wagoRoundBytes === roundBytes || (gates && wagoRoundBytes === 32 * 1024 * 1024));
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const mean = rates => {
  assert.equal(rates.length, 2);
  return Math.sqrt(rates[0] * rates[1]);
};

for (const size of [65536, 1048576]) {
  for (const engine of ["v8", "jsc", "wago"]) {
    const hashes = Object.fromEntries(profiles.map(profile => [profile, sha(`${engine}/${profile}.wasm`)]));
    if (!bias && !conditional) {
      assert.equal(hashes.native, hashes.hand);
      assert.equal(hashes.swar, hashes["swar-hand"]);
    }
    const rates = new Map();
    const save = (kernel, comparison, profile, rate) => {
      assert.ok(kernels.includes(kernel));
      const key = [kernel, comparison, profile].join("/");
      if (!rates.has(key)) rates.set(key, []);
      rates.get(key).push(rate);
    };
    for (const [index, order] of orders.entries()) {
      if (engine === "wago") {
        const rows = load(`wago-${order}-${size}`);
        assert.equal(rows.length, kernels.length * profiles.length);
        assert.deepEqual(new Set(rows.map(row => `${row.kernel}/${row.name}`)),
          new Set(kernels.flatMap(kernel => profiles.map(profile => `${kernel}/${profile}`))));
        for (const row of rows) {
          assert.deepEqual([row.arch, row.inputSha256, row.size, row.calls, row.bufferPhase, row.order, row.sha256],
            ["arm64", input, size, wagoRoundBytes / size, 0, order, hashes[row.name]]);
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(row.medianNS, median(row.samplesNS));
          save(row.kernel, "all", row.name, (wagoRoundBytes / (1024 * 1024)) * 1e9 / row.medianNS);
        }
      } else for (const [id, left, right] of pairs) {
        const rows = load(`${engine}-${id}-${order}-${size}`);
        assert.deepEqual(rows.map(row => row.name), kernels);
        for (const row of rows) {
          assert.deepEqual([row.arch, row.engine, row.inputSha256, row.length, row.callsPerRound, row.bufferPhases],
            ["arm64", engine === "v8" ? "V8" : "JavaScriptCore", input, size, 8388608 / size, [0, 0]]);
          const modules = index ? [hashes[right], hashes[left]] : [hashes[left], hashes[right]];
          assert.deepEqual(row.moduleSha256, modules);
          save(row.name, id, left, 8000 / median(row.samples.map(samples => samples[index])));
          save(row.name, id, right, 8000 / median(row.samples.map(samples => samples[1 - index])));
        }
      }
    }
    for (const kernel of kernels) {
      const rate = (comparison, profile) => mean(rates.get([kernel, engine === "wago" ? "all" : comparison, profile].join("/")));
      const wordControl = rate("swar-control", "swar-control"), word = rate("swar-control", "swar");
      const wordPlain = rate("plain-swar", "plain"), wordPaired = rate("plain-swar", "swar");
      if (conditional) {
        console.log(JSON.stringify({ size, engine, kernel, wordControl, word, wordPlain, wordPaired,
          wordGain: word / wordControl, wordVsPlain: wordPaired / wordPlain }));
        continue;
      }
      const plain = rate("plain-native", "plain"), native = rate("plain-native", "native");
      const extra = {};
      if (maps) {
        extra.wordHand = rate("swar-hand", "swar-hand");
        extra.wordPairedHand = rate("swar-hand", "swar");
        extra.wordSingle = rate("swar-one", "swar-one");
        extra.wordPairedSingle = rate("swar-one", "swar");
        extra.wordVsHand = extra.wordPairedHand / extra.wordHand;
        extra.wordVsSingle = extra.wordPairedSingle / extra.wordSingle;
      } else if (bias || clips || narrow || affine) {
        extra.nativeControl = rate("control-native", "control");
        extra.nativePairedControl = rate("control-native", "native");
        extra.hand = rate("hand-native", "hand");
        extra.nativePairedHand = rate("hand-native", "native");
        extra.nativeVsControl = extra.nativePairedControl / extra.nativeControl;
        extra.nativeVsHand = extra.nativePairedHand / extra.hand;
      }
      if (narrow) {
        extra.fold = rate("fold-native", "fold");
        extra.nativePairedFold = rate("fold-native", "native");
        extra.nativeVsFold = extra.nativePairedFold / extra.fold;
      }
      console.log(JSON.stringify({ size, engine, kernel, plain, native, wordControl, word, wordPlain, wordPaired,
        nativeGain: native / plain, wordGain: word / wordControl, wordVsPlain: wordPaired / wordPlain,
        ...extra }));
    }
  }
}
