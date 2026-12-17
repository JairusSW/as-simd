import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [arch] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const out = process.env.AS_SIMD_COHORT_DIR ?? "build/current-cohort/" + arch;
const asc = "node_modules/.bin/asc";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const equalInputs = process.env.AS_SIMD_BULK_EQUAL_INPUTS;
const wagoEqualInputs = process.env.AS_SIMD_COHORT_WAGO_EQUAL_INPUTS;
const extremaBorrow = process.env.AS_SIMD_WORD_EXTREMA_BORROW;
const shiftedUnary = process.env.AS_SIMD_UNARY_SHIFTED_STREAM;
const shiftedBinary = process.env.AS_SIMD_BINARY_SHIFTED_STREAM;
const peeledBinary = process.env.AS_SIMD_BINARY_PEEL;
const forwardOverlap = process.env.AS_SIMD_GROUPED_FORWARD_OVERLAP;
const parityStream = process.env.AS_SIMD_TERNARY_PARITY_STREAM;
const sparseRecords = process.env.AS_SIMD_SPARSE_RECORD_COUNT;
const laneEquality = process.env.AS_SIMD_LANE_EQUALITY;
const integerAffine = process.env.AS_SIMD_INTEGER_AFFINE;
const productFactoring = process.env.AS_SIMD_FACTOR_INTEGER_PRODUCTS;
const boxSum = process.env.AS_SIMD_NATIVE_BOX_SUM;
const weightedSums = process.env.AS_SIMD_FACTOR_WEIGHTED_SUMS;
const fir = process.env.AS_SIMD_ROLLING_FIR;
const sqrtComparisons = process.env.AS_SIMD_SQRT_COMPARISONS;
const divComparisons = process.env.AS_SIMD_DIV_COMPARISONS;
const affineComparisons = process.env.AS_SIMD_AFFINE_COMPARISONS;
const floatRanges = process.env.AS_SIMD_FLOAT_RANGES;
const roundComparisons = process.env.AS_SIMD_ROUND_COMPARISONS;
const integerConversions = process.env.AS_SIMD_INT_FLOAT_COMPARISONS;
const integerOperandPairs = process.env.AS_SIMD_INT_FLOAT_PAIRS;
const extendedNarrowMasks = process.env.AS_SIMD_EXTENDED_NARROW_MASKS;
const nativeFloatPairs = process.env.AS_SIMD_NATIVE_FLOAT_PAIRS;
const unsignedSaturation = process.env.AS_SIMD_WORD_UNSIGNED_SAT_STREAM;
const laneIntervals = process.env.AS_SIMD_LANE_INTERVALS;
const portable = process.env.AS_SIMD_COHORT_PORTABLE === "1";
const optimized = portable ? ["portable"] : ["v8", "jsc", "wago"];
const profiles = ["plain", "hand", ...optimized];
if (process.env.AS_SIMD_COHORT_SWAR === "1") profiles.push("polyfill", ...optimized.map(profile => "swar-" + profile));
const paths = Object.fromEntries(profiles.map(profile => [profile, out + "/" + profile + ".wasm"]));
mkdirSync(out, { recursive: true });
for (const profile of profiles) {
  const source = profile === "hand" ? "corpora/handwritten/index.ts" : "corpora/applications/index.ts";
  const automatic = profile !== "plain" && profile !== "hand";
  const polyfill = profile === "polyfill";
  const scalar = polyfill || profile.startsWith("swar-");
  const profileEqualInputs = profile === "wago" ? wagoEqualInputs ?? equalInputs : equalInputs;
  const profileEnv = polyfill ? { ...env, AS_SIMD_OPTIMIZE: "0" } : automatic && !portable ? {
    ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: profile.replace(/^swar-/, ""),
    ...(profileEqualInputs === undefined ? {} : { AS_SIMD_BULK_EQUAL_INPUTS: profileEqualInputs }),
    ...(extremaBorrow === undefined ? {} : { AS_SIMD_WORD_EXTREMA_BORROW: extremaBorrow }),
    ...(shiftedUnary === undefined ? {} : { AS_SIMD_UNARY_SHIFTED_STREAM: shiftedUnary }),
    ...(shiftedBinary === undefined ? {} : { AS_SIMD_BINARY_SHIFTED_STREAM: shiftedBinary }),
    ...(peeledBinary === undefined ? {} : { AS_SIMD_BINARY_PEEL: peeledBinary }),
    ...(forwardOverlap === undefined ? {} : { AS_SIMD_GROUPED_FORWARD_OVERLAP: forwardOverlap }),
    ...(parityStream === undefined ? {} : { AS_SIMD_TERNARY_PARITY_STREAM: parityStream }),
    ...(sparseRecords === undefined ? {} : { AS_SIMD_SPARSE_RECORD_COUNT: sparseRecords }),
    ...(laneEquality === undefined ? {} : { AS_SIMD_LANE_EQUALITY: laneEquality }),
    ...(integerAffine === undefined ? {} : { AS_SIMD_INTEGER_AFFINE: integerAffine }),
    ...(productFactoring === undefined ? {} : { AS_SIMD_FACTOR_INTEGER_PRODUCTS: productFactoring }),
    ...(boxSum === undefined ? {} : { AS_SIMD_NATIVE_BOX_SUM: boxSum }),
    ...(weightedSums === undefined ? {} : { AS_SIMD_FACTOR_WEIGHTED_SUMS: weightedSums }),
    ...(fir === undefined ? {} : { AS_SIMD_ROLLING_FIR: fir }),
    ...(sqrtComparisons === undefined ? {} : { AS_SIMD_SQRT_COMPARISONS: sqrtComparisons }),
    ...(divComparisons === undefined ? {} : { AS_SIMD_DIV_COMPARISONS: divComparisons }),
    ...(affineComparisons === undefined ? {} : { AS_SIMD_AFFINE_COMPARISONS: affineComparisons }),
    ...(floatRanges === undefined ? {} : { AS_SIMD_FLOAT_RANGES: floatRanges }),
    ...(roundComparisons === undefined ? {} : { AS_SIMD_ROUND_COMPARISONS: roundComparisons }),
    ...(integerConversions === undefined ? {} : { AS_SIMD_INT_FLOAT_COMPARISONS: integerConversions }),
    ...(integerOperandPairs === undefined ? {} : { AS_SIMD_INT_FLOAT_PAIRS: integerOperandPairs }),
    ...(extendedNarrowMasks === undefined ? {} : { AS_SIMD_EXTENDED_NARROW_MASKS: extendedNarrowMasks }),
    ...(nativeFloatPairs === undefined ? {} : { AS_SIMD_NATIVE_FLOAT_PAIRS: nativeFloatPairs }),
    ...(unsignedSaturation === undefined ? {} : { AS_SIMD_WORD_UNSIGNED_SAT_STREAM: unsignedSaturation }),
    ...(laneIntervals === undefined ? {} : { AS_SIMD_LANE_INTERVALS: laneIntervals }),
  } : env;
  execFileSync(asc, [source, "--config", "none", scalar ? "--disable" : "--enable", "simd", "-O3", "--exportRuntime",
    ...(automatic ? ["--transform", "./transform"] : []), "-o", paths[profile]], {
    env: profileEnv,
    stdio: "inherit",
  });
}
execFileSync(process.execPath, ["corpora/check.mjs", ...Object.values(paths)], { stdio: "inherit" });
const manifest = {
  arch,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  asc: execFileSync(asc, ["--version"], { encoding: "utf8" }).trim(),
  sha256: Object.fromEntries(profiles.map(profile =>
    [profile, createHash("sha256").update(readFileSync(paths[profile])).digest("hex")])),
};
writeFileSync(out + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
