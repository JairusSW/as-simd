import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const out = "build/float-formats";
const results = process.argv[2] ?? join(out, "results");
const arch = process.argv[3] ?? process.arch;
const signalNative = process.argv[4] === "signal-native";
const signalMemory = process.argv[4] === "signal-memory";
const signalStream = process.argv[4] === "signal-stream";
const signalRounding = process.argv[4] === "signal-rounding";
const signalComparison = signalNative || signalMemory || signalStream || signalRounding;
const signal = process.argv[4] === "signal" || signalComparison;
const nativeStrictDot = process.argv[4] === "native-strict-dot";
const strictDot = process.argv[4] === "strict-dot" || nativeStrictDot;
const swar = process.argv[4] === "swar";
const decodeSchedules = process.argv[4] === "decode-schedules";
const dotLookup = process.argv[4] === "dot-lookup";
const prepared = ["prepared-compact", "prepared-grouped"].includes(process.argv[4]);
const compactDots = process.argv[4] === "compact-dots" || prepared;
const fp8Convert = /^fp8-convert(?:-simd|-swar)?$/.test(process.argv[4] ?? "");
const fp4Auto = process.argv[4] === "fp4-dot-auto";
const fp4Split = process.argv[4] === "fp4-dot-split";
const fp4Relaxed = fp4Auto || fp4Split || process.argv[4] === "fp4-dot-relaxed";
const fp4PairInput = /^fp4-(pairs|batch)-/.test(process.argv[4] ?? "");
const defaultPairLookup = process.argv[4] === "pair-lookup-default";
const signedPairLookup = /^pair-lookup-(signed(?:-padded)?)$/.exec(process.argv[4] ?? "")?.[1];
const pairLookup = process.argv[4] === "pair-lookup" || defaultPairLookup || signedPairLookup !== undefined;
const profileEngines = signal || decodeSchedules || pairLookup || ["fp4-pairs-auto", "fp4-batch-auto"].includes(process.argv[4]) ||
  process.argv[4]?.startsWith("fp4-pairs-mx-scale-");
const fp4Dot = fp4PairInput || fp4Relaxed || ["fp4-dot", "fp4-dot-simd"].includes(process.argv[4]);
const mxLookup = process.argv[4] === "mx-lookup";
const dot = process.argv[4] === "dot" || process.argv[4] === "dot-swar" || dotLookup;
const mxDecode = /^mx-decode-(?:simd|swar)$/.test(process.argv[4] ?? "");
const mxEncode = /^mx-encode-(?:(?:finite-)?simd|(?:(?:compact|finite)-)?swar|batch|reduce)$/.test(process.argv[4] ?? "");
const mxCompare = mxDecode || mxEncode;
const mx = process.argv[4] === "mx" || mxLookup || mxCompare;
const lookup = process.argv[4] === "lookup" || pairLookup;
const convert = /^convert(?:-(?:compact-)?swar|-packed|-fp6(?:-words|-mul)?)?$/.test(process.argv[4] ?? "") || lookup;
const fp16 = /^fp16(?:-encode(?:-branch)?)?-(?:simd|swar)$/.test(process.argv[4] ?? "");
const fp16Encode = fp16 && process.argv[4].startsWith("fp16-encode");
const packed = compactDots || fp4Dot || dot || convert || mxLookup || mxCompare || fp16 || fp8Convert;
const phaseZero = signal || decodeSchedules || compactDots || fp4Dot || lookup || dotLookup || mxLookup || mxCompare || fp16 || fp8Convert;
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputFile = decodeSchedules ? "decode-schedules-input.bin" : pairLookup ? "pair-lookup-input.bin" : fp8Convert ? "fp8-convert-input.bin" : compactDots ? "compact-dots-input.bin" : fp4Dot ? "fp4-dot-input.bin" : fp16Encode ? "fp16-encode-input.bin" : fp16 ? "fp16-input.bin" : mxEncode ? "mx-encode-input.bin" : mxDecode ? "mx-decode-input.bin" : mx ? "mx-input.bin" : convert ? "convert-input.bin" : dot ? "dot-input.bin" : "input.bin";
const profiles = signedPairLookup ? ["fp4", signedPairLookup] :
  packed ? ["prior", defaultPairLookup ? "default" : "packed"] : swar ? ["prior", "swar"] : ["plain", "simd"];
const stagedProfiles = ["floatStages2", "floatStages4", "floatStages8"];
const comparisons = decodeSchedules ? ["upper", "narrow", "combined"].map(mode => ["control", mode]) :
  strictDot ? (nativeStrictDot ? ["ordered4", "staged2", "staged4", "staged8"] : ["one", "two", "four"]).flatMap(schedule =>
  ["control", "plain", "hand"].map(control => [control, schedule])) : signalNative ? [
  ...["hand", "default", "loads4", ...stagedProfiles].map(candidate => ["plain", candidate]),
  ...stagedProfiles.map(candidate => ["hand", candidate]),
] : signalStream ? [["plain", "auto"], ...["direct2", "direct4", "direct8", "words4", "default"].map(mode => ["auto", mode]),
  ["plain", "default"]] : signalRounding ? [["plain", "default"], ["prior", "default"],
  ...["edges2", "edges4", "edges8"].map(mode => ["default", mode]), ["plain", "edges4"], ["hand", "edges4"]] :
  signalMemory ? [["plain", "direct-memory"], ["auto", "direct-store"], ["auto", "direct-memory"],
  ["direct-store", "direct-memory"]] : signal ? ["plain", "direct", "packed"].map(control => [control, "auto"]) : [profiles];
const moduleRoot = pairLookup ? join(out, "pair-lookup", arch) : signal ? join(out, process.argv[4], arch) :
  decodeSchedules ? join(out, "decode-schedules", arch) :
  join(out, strictDot || packed || mx ? process.argv[4] : swar ? "decode" : "bench");
const divisor = new Map(signal ? [
  ["quantizeEnvelope32", 1], ["gridOverlap64", 1], ["pseudoClamp32", 1],
] : fp8Convert ? [
  ["f16ToE4M3", 1], ["f16ToE5M2", 1], ["bf16ToE4M3", 1], ["bf16ToE5M2", 1],
] : compactDots ? [
  ["e2m3Dot", 1], ["e3m2Dot", 1], ["e4m3Dot", 1], ["mxFp8Dot", 1],
  ["mxMixedDot", 1], ["mxFp6Fp8Dot", 1], ["mxFp4Fp6Dot", 1],
] : fp4Dot ? [["fp4Dot", 1], ["mxFp4Dot", 1]] : fp16Encode ? [["fp16Encode", 1]] : fp16 ? [["fp16Decode", 2], ["fp16Dot", 1]] : mxDecode ? [
  ["mxFp4Decode", 128 / 17], ["mxE2M3Decode", 128 / 25], ["mxE3M2Decode", 128 / 25],
  ["mxE4M3Decode", 128 / 33], ["mxE5M2Decode", 128 / 33],
] : mxEncode ? [
  ["mxFp4Encode", 1], ["mxE2M3Encode", 1], ["mxE3M2Encode", 1], ["mxE4M3Encode", 1], ["mxE5M2Encode", 1],
] : mx ? [
  ["mxFp4Dot", 1], ["mxFp8Dot", 1], ["mxMixedDot", 1], ["mxFp4Encode", 1], ["mxFp4Decode", 128 / 17],
] : convert ? [
  ["fp4Encode", 1], ["e2m3Encode", 1], ["e3m2Encode", 1], ["e4m3Encode", 1], ["e5m2Encode", 1], ["fp16Encode", 1],
  ["e2m3Decode", 16 / 3], ["e3m2Decode", 16 / 3], ["e4m3Decode", 4], ["e5m2Decode", 4], ["fp16Decode", 2],
] : dot ? [
  ["e2m3Dot", 1], ["e3m2Dot", 1], ["e4m3Dot", 1], ["e5m2Dot", 1], ["fp16Dot", 1], ["bf16Dot", 1],
] : [
  ["fp4Dot", 1], ["fp4Decode", 8], ["bf16Decode", 2], ["bf16Encode", 1],
  ["fp32Dot", 1], ["fp64Dot", 1],
]);
if (swar || decodeSchedules)
  for (const key of divisor.keys()) if (!key.endsWith("Decode")) divisor.delete(key);
if (strictDot)
  for (const key of divisor.keys()) if (key !== "fp32Dot" && key !== "fp64Dot") divisor.delete(key);
if (lookup)
  for (const key of divisor.keys()) if (!key.endsWith("Decode") || key === "fp16Decode") divisor.delete(key);
if (pairLookup) divisor.set("fp4Decode", 8);
if (dotLookup) divisor.delete("fp16Dot");
if (mxLookup)
  for (const key of divisor.keys()) if (key !== "mxFp8Dot" && key !== "mxMixedDot") divisor.delete(key);
if (prepared) {
  divisor.set("e5m2Dot", 1);
  divisor.set("e2m3Decode", 16 / 3);
  divisor.set("e3m2Decode", 16 / 3);
  divisor.set("e4m3Decode", 4);
  divisor.set("e5m2Decode", 4);
}
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => value > 0 && Number.isFinite(value)));
  return samples.toSorted((a, b) => a - b)[4];
}
const read = (runtime, order, size) =>
  readFileSync(join(results, `${runtime}-${order}-${size}.jsonl`), "utf8").trim().split("\n").map(JSON.parse);
function inputBytes(kernel, size, scale) {
  switch (kernel) {
    case "mxFp4Dot": return Math.floor(size / 17) * 17;
    case "mxFp8Dot": return Math.floor(size / 33) * 33;
    case "mxMixedDot": return Math.floor(size / 33) * 17;
    case "mxFp6Fp8Dot": return Math.floor(size / 33) * 25;
    case "mxFp4Fp6Dot": return Math.floor(size / 25) * 17;
    case "e2m3Dot":
    case "e3m2Dot": return size - size % 3;
    default: return size / scale;
  }
}

for (const size of [65536, 1048576]) {
  const inputHash = hash(signal ? join(moduleRoot, "v8", "input.bin") :
    join(strictDot ? moduleRoot : out, fp4PairInput ? `fp4-pairs-input-${size}.bin` : inputFile));
  const calls = ((strictDot || compactDots || fp4Dot || convert || mx || dotLookup || fp16 || fp8Convert ? 4 : 32) * 1048576) / size;
  for (const [runtime, engine] of [["node", "V8"], ["bun", "JavaScriptCore"], ["wago", "Wago"]]) {
    if (fp4Relaxed && runtime === "bun") continue;
    const dir = profileEngines ? join(moduleRoot, { node: "v8", bun: "jsc", wago: "wago" }[runtime]) : moduleRoot;
    const orders = ["forward", "reverse"];
    const wago = runtime === "wago";
    const wagoCaptures = wago ? orders.map(order => read(runtime, order, size)) : undefined;
    const profileCount = wago ? new Set(comparisons.flat()).size : 1;
    for (const profiles of comparisons) {
      const hashes = profiles.map(profile => hash(join(dir, profile + ".wasm")));
      const receipt = strictDot || signalComparison || decodeSchedules ? `${profiles.join("-")}-${runtime}` :
        signal ? `${profiles[0]}-${runtime}` : runtime;
      const captures = wagoCaptures ?? orders.map(order => read(receipt, order, size));
      for (const rows of captures) assert.equal(rows.length, divisor.size * profileCount);
      for (const [kernel, scale] of divisor) {
        const bytes = inputBytes(kernel, size, scale);
        const paired = wago ? undefined : captures.map(rows => rows.find(row => row.name === kernel));
        const rates = profiles.map((profile, i) => {
          const times = captures.map((rows, j) => {
            if (wago) {
              const row = rows.find(row => row.kernel === kernel && row.name === profile);
              assert.equal(row.inputSha256, inputHash);
              assert.equal(row.sha256, hashes[i]);
              assert.equal(row.order, orders[j]);
              assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
              assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
              assert.equal(row.size, size);
              assert.equal(row.calls, calls);
              if (phaseZero) assert.equal(row.bufferPhase, 0);
              assert.equal(row.medianNS, median(row.samplesNS));
              return row.medianNS / 1e6;
            }
            const row = paired[j];
            assert.equal(row.arch, arch);
            assert.equal(row.engine, engine);
            assert.equal(row.inputSha256, inputHash);
            assert.deepEqual(row.moduleSha256, j ? hashes.toReversed() : hashes);
            assert.equal(row.length, size);
            assert.equal(row.callsPerRound, calls);
            if (phaseZero) assert.deepEqual(row.bufferPhases, [0, 0]);
            if (signal) assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
            return median(row.samples.map(pair => pair[i ^ j]));
          });
          return 1000 * bytes * calls / (1048576 * Math.sqrt(times[0] * times[1]));
        });
        const [baseline, candidate] = rates;
        const throughputs = strictDot || signalComparison || decodeSchedules ? { control: profiles[0], variant: profiles[1], baseline, candidate } :
          signal ? { control: profiles[0], baseline, automatic: candidate } :
          fp4Split ? { chained: baseline, split: candidate } :
          fp4Auto ? { hand: baseline, automatic: candidate } :
          fp4Relaxed ? { simd: baseline, relaxed: candidate } :
          packed && process.argv[4] !== "fp8-convert" ? { [profiles[0]]: baseline, [profiles[1]]: candidate } :
          swar ? { prior: baseline, swar: candidate } : { scalar: baseline, simd: candidate };
        const speedup = signal && paired ? Math.sqrt(paired[0].median / paired[1].median) : candidate / baseline;
        console.log(JSON.stringify({ arch, engine, kernel, bytes, ...throughputs, speedup }));
      }
    }
  }
}
