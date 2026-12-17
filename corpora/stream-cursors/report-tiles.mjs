import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [input, receipts] = process.argv.slice(2);
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(input);
const phase = process.env.AS_SIMD_BUFFER_PHASE === undefined ? undefined : Number(process.env.AS_SIMD_BUFFER_PHASE);
const skew = process.env.AS_SIMD_OUTPUT_SKEW === undefined ? undefined : Number(process.env.AS_SIMD_OUTPUT_SKEW);
const suiteProfiles = {
  "horizontal-extrema": ["plain", "control", "hand", "one", "two", "four"],
  "horizontal-extrema-swar": ["plain", "simd", "control", "hand", "packed", "banks", "scalar32", "direct", "direct32"],
  "chacha-rounds": ["plain", "control", "auto", "hand", "two"],
  "chacha-interleave": ["plain", "control", "two", "interleave"],
  "chacha-widths": ["plain", "interleave", "blocks3", "blocks4", "blocks2x2", "blocks4x2", "transpose", "transpose2", "hand4", "hand4x2"],
  "chacha-transpose": ["plain", "interleave", "hand", "preferred"],
  "affine-counts": ["plain", "control", "hand", "auto2", "auto4", "auto8", "wide4"],
  "affine-counts-preset": ["plain", "control", "handwide", "selected"],
  "buffer-addressing-auto": ["plain", "control", "end", "auto4", "auto8"],
  "buffer-addressing-pairs": ["plain", "control", "hand-pair", "hand-reverse", "pairs4", "pairs4r", "end4p", "end4pr", "end8p", "end8pr"],
  "buffer-addressing-pairs-preset": ["plain", "hand", "control", "auto"],
  "buffer-addressing": ["plain", "control", "cursor", "index", "end", "aligned"],
  "byte-alignment": ["control", "align4", "align8"],
  "lane-alignment": ["control", "align4", "align8"],
  "alignment-anchor": ["control", "store4", "load4"],
  "alignment-in-place": ["control", "place4"],
  "alignment-selected": ["control", "current"],
  "alignment-unary": ["control", "current"],
  "alignment-width": ["control", "align1", "align2", "align4"],
  "buffer-addressing-preset": ["plain", "hand", "control", "auto"],
  "stream-tiles": ["plain", "hand", "control", "loads8r", "tiles4", "tiles8", "tiles8r"],
  "stream-pairs": ["plain", "hand", "control", "pairs4", "pairs8", "pairs8r", "pairs4m"],
  "stream-ternary": ["plain", "hand", "control", "loads4r", "pairs4m", "gp4", "fold4r", "fold8r", "fold16r"],
  "stream-ternary-preset": ["plain", "hand", "control", "auto"],
  "stream-ternary-pipeline": ["plain", "hand", "control", "fold4pipe", "fold8pipe"],
  "stream-ternary-tile": ["plain", "hand", "control", "fold4tile", "fold8tile", "fold16tile"],
  "stream-ternary-tile-preset": ["plain", "hand", "control", "auto"],
  "stream-outlined": ["control", "outline"],
  "masked-mixer": ["plain", "hand", "control", "vector", "words"],
  "masked-mixer-runtime": ["plain", "hand", "control", "vector", "words"],
  "masked-mixer-runtime-all": ["plain", "hand", "control", "vector", "words", "all-vector", "all-words"],
  "mixed-two-source": ["plain", "hand", "gp-loads", "vector-loads"],
  "mixed-two-source-inputs": ["plain", "hand", "gp-loads", "vector-loads", "vector-inputs", "inputs-gp-store", "simd", "all-gp"],
  "stream-pipeline": ["plain", "hand", "control", "tiles4", "tiles8r", "pipeline4", "pipeline8r"],
  "stream-pipeline-compact": ["plain", "hand", "control", "pipeline4", "pipeline4c"],
  "stream-tile-preset": ["plain", "hand", "control", "auto"],
  "batch-single": ["plain", "hand", "hand-batch", "control", "lanes2", "lanes4", "lanes8"],
  "batch-single-refine": ["plain", "control", "simple", "compare"],
  "batch-single-misses": ["control", "hand", "misses"],
  "word-captures": ["plain", "hand", "control", "captures", "lanes", "wide", "full"],
  "word-capture-stages": ["plain", "hand", "control", "captures", "stages"],
  "word-lane-algebra": ["plain", "hand", "control", "core", "compare", "all"],
  "generic-unsigned": ["plain", "control", "hand", "auto"],
  "generic-bitmasks": ["plain", "control", "hand", "auto"],
  "generic-ordered": ["plain", "control", "hand", "auto", "native"],
  "adler-bounded-dot": ["plain", "control", "auto", "hand"],
  "adler-word-locals": ["plain", "control", "auto", "hand"],
  "adler-pairwise": ["plain", "control", "auto"],
  "adler-pair-weights": ["plain", "control", "auto"],
  "adler-scan": ["plain", "control", "auto", "hand"],
  "adler-factor-weights": ["plain", "hand", "control", "vector", "mixed", "factor-vector", "factor-mixed"],
  "adler-narrow-reductions": ["plain", "hand", "control", "mix-control", "vector-control", "mixed", "vector"],
  "zlib-forward": ["plain", "swar-control", "swar-auto"],
  "adler-groups": ["plain", "fused", "hand-mixed", "control", "vec2", "vec4", "mix2", "mix4", "gp2"],
  "byte-dots": ["plain", "hand", "control", "auto"],
  "strict-byte-dots": ["plain", "hand", "relaxed", "pack", "shuffle", "auto"],
  "guarded-byte-dots": ["relaxed", "guard"],
  "word-stride4-gather": ["plain", "control", "hand", "auto"],
  "native-magnitude-compose": ["plain", "control", "hand", "auto"],
  "map-fingerprint-rotations": ["plain", "control", "hand", "auto"],
  "map-forward-windows": ["plain", "hand", "register1", "register2", "register4", "register8", "memory4"],
  "map-forward-windows-tuned": ["plain", "control", "hand8", "memory8", "selected"],
  "native-magnitude": ["plain", "control", "hand", "auto"],
  "native-quad-channels": ["plain", "control", "hand", "auto"],
  "native-channel-interleave": ["plain", "control", "hand", "auto"],
  "native-stereo-shuffles": ["plain", "control", "hand", "auto"],
  "stereo-halfword-stores": ["plain", "control", "hand", "auto"],
  "stereo-byte-stores": ["plain", "control", "hand", "auto"],
  "channel-shuffle": ["plain", "direct", "control", "hand", "auto"],
  "lane-memory": ["plain", "direct", "control", "hand", "auto"],
  "lane-shuffle-share": ["plain", "control", "hand", "shared", "auto"],
  "prefix-carry": ["plain", "control", "hand", "auto"],
  "prefix-carry-mutable": ["plain", "control", "hand", "auto", "contiguous"],
  "prefix-carry-words": ["plain", "control", "hand", "auto", "multiply", "independent", "mixed", "vector"],
  "word-map-scratch": ["auto", "private"],
  "word-wide-popcount-schedule": ["plain", "control", "hand", "auto"],
  "word-wide-popcount": ["plain", "control", "hand", "auto"],
  "word-grouped-popcount": ["plain", "direct", "control", "hand", "auto"],
  "bitmap-map-count-word": ["plain", "direct", "control", "scalar", "hand", "auto"],
  "bitmap-map-count": ["plain", "control", "hand", "fused", "auto"],
  "bitmap-map-count-byte": ["plain", "control", "hand", "auto", "short"],
  "word-popcount-loads": ["plain", "prior", "control", "hand", "auto"],
  "wide-sign-counts": ["plain", "control", "hand", "shuffle", "narrow", "swar"],
  "word-sign-loop": ["plain", "control", "hand", "lanes", "end"],
  "equal-input-maps": ["plain", "control", "hand", "auto"],
  "equal-indexed-maps": ["plain", "control", "hand", "auto"],
  "equal-indexed-cursors": ["plain", "control", "hand", "auto"],
  "equal-indexed-selected": ["plain", "control", "hand", "auto"],
  "equal-indexed-native-layout": ["plain", "control", "hand", "auto"],
  "equal-indexed-swar": ["plain", "control", "hand", "auto"],
  "equal-indexed-swar-bulk": ["plain", "control", "hand", "auto"],
  "equal-cursor-swar": ["plain", "control", "hand", "auto"],
  "equal-bitwise-maps": ["plain", "control", "hand", "auto"],
  "equal-bitwise-swar": ["plain", "control", "hand", "auto"],
  "equal-mask-trees": ["plain", "control", "hand", "auto"],
  "equal-wide-words": ["plain", "control", "hand", "auto"],
  "word-unary-stream": ["plain", "hand", "control", "auto"],
  "word-indexed-stream": ["plain", "hand", "control", "auto"],
  "word-permutation-stream": ["plain", "hand", "control", "auto"],
  "word-scratch-cohort": ["plain", "control", "local", "private", "default"],
  "word-widened-gain": ["plain", "polyfill", "control", "hand", "auto"],
  "word-gain": ["plain", "polyfill", "control", "hand", "auto"],
  "word-shifts": ["plain", "polyfill", "control", "hand", "auto"],
  "word-residuals": ["plain", "polyfill", "control", "hand", "auto"],
  "word-residuals-select": ["plain", "polyfill", "control", "hand", "auto", "native"],
  "image-moments": ["plain", "auto", "polyfill", "swar", "packed", "inline"],
  "raster-auto-batch": ["plain", "hand", "auto", "auto-mixed", "gp-batch", "auto-batch"],
  "raster-auto-early": ["plain", "hand", "auto", "auto-mixed", "auto-early", "auto-early-single"],
  "raster-auto-mixed": ["plain", "hand", "auto", "gp-load", "auto-mixed"],
  "raster-comparison": ["plain", "hand", "auto", "polyfill", "swar", "gp-extract", "gp-load", "sparse"],
  "saturating-gain": ["plain", "control", "auto", "hand", "hand-auto"],
  "range-shifts": ["plain", "control", "auto", "hand", "word-control", "word"],
  "wrapping-shifts": ["plain", "control", "auto", "hand", "hand-auto"],
  "word-midpoints": ["plain", "polyfill", "control", "hand", "auto"],
  "word-popcount-shuffle": ["plain", "control", "hand", "auto", "shuffle"],
  "word-constant-byte-pairs": ["plain", "direct", "control", "hand", "auto"],
  "constant-byte-pairs": ["plain", "control", "hand", "auto"],
  "native-byte-differences": ["plain", "control", "auto"],
  "signed-byte-dots": ["plain", "direct", "control", "hand", "auto"],
  "constant-byte-dot-scratch": ["auto", "private", "hand"],
  "constant-byte-dots": ["plain", "native", "direct", "control", "hand", "auto"],
  "constant-halfword-dots": ["plain", "control", "auto", "hand"],
  "biased-halfword-dots": ["plain", "control", "auto", "hand"],
  "narrow-words": ["plain", "control", "auto", "hand"],
  "shifted-narrow-words": ["plain", "control", "auto", "hand"],
  "q15-words": ["plain", "control", "auto", "hand"],
  "q15-stereo": ["plain", "control", "auto", "hand"],
  "pattern-fill": ["plain", "control", "auto", "hand"],
  "word-pattern-fill": ["plain", "control", "auto", "hand"],
  "reverse-bulk": ["plain", "control", "auto", "hand"],
  "reverse-word-bulk": ["plain", "control", "auto", "hand"],
  "widened-arithmetic": ["plain", "control", "auto", "hand"],
  "widened-paired-products": ["plain", "control", "auto", "hand"],
  "flac-word-reduce": ["simd", "control", "auto", "crc"],
  "flac-pack-words": ["simd", "control", "auto"],
  "flac-pack-crc": ["plain", "control", "auto", "hand", "words-control", "words"],
  "flac-pack-crc-mixed": ["control", "gp", "extract", "words"],
  "flac-pack-crc-copy": ["control", "hand"],
  "flac-pack-crc-copy-schedule": ["control", "simd", "words", "late"],
  "flac-pack-crc-copy-split": ["control", "words", "split"],
  "flac-pack-crc-copy-entry": ["control", "words", "split", "entry"],
  "flac-pack-all": ["control", "auto", "mixed", "words"],
  "flac-pack-even": ["plain", "control", "auto"],
  "flac-pack12": ["plain", "control", "auto", "hand"],
  "weighted-average": ["plain", "control", "auto", "hand"],
  "widened-words": ["plain", "control", "auto", "hand"],
  "signed-uniform-saturation": ["plain", "control", "auto"],
  "uniform-clamp-levels": ["plain", "control", "auto"],
  "word-predicate-counters": ["plain", "control", "auto"],
  "adler-byte-dots": ["plain", "hand", "control", "weights", "both"],
  "adler-word-batch": ["plain", "control", "auto", "hand"],
  "adler-word-wide": ["plain", "native", "hand", "control", "auto"],
  "adler-bulk-copy": ["plain", "native", "previous", "control", "auto", "paired"],
  "adler-indexed-copy": ["plain", "native", "control", "auto", "paired", "bulk"],
  "adler-word-group": ["plain", "control", "auto", "deferred", "hand", "mix-control", "mixed"],
};
const read = name => {
  const bytes = readFileSync(join(receipts, name));
  const decoded = name.endsWith(".gz") ? gunzipSync(bytes) : bytes;
  return decoded.toString("utf8").trim().split("\n").map(JSON.parse);
};
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const throughput = (size, calls, clock, a, b) => size * calls * clock / (1048576 * Math.sqrt(a * b));
const mixedPairs = new Map();
const mixedRows = [];
const mixedComparisons = new Map([
  ["hand", ["plain", "hand"]],
  ["gp-loads", ["plain", "gp-loads"]],
  ["vector-loads", ["plain", "vector-loads"]],
  ["gp-loads-hand", ["hand", "gp-loads"]],
  ["vector-loads-hand", ["hand", "vector-loads"]],
]);
const maskedComparisons = new Map([
  ["plain-to-vector", ["plain", "vector"]],
  ["control-to-vector", ["control", "vector"]],
  ["hand-to-vector", ["hand", "vector"]],
  ["control-to-words", ["control", "words"]],
  ["vector-to-words", ["vector", "words"]],
]);
const maskedRuntimeComparisons = new Map([
  ...maskedComparisons,
  ["plain-to-words", ["plain", "words"]],
  ["hand-to-words", ["hand", "words"]],
]);
const maskedAllComparisons = new Map([
  ...maskedRuntimeComparisons,
  ["plain-to-all-vector", ["plain", "all-vector"]],
  ["plain-to-all-words", ["plain", "all-words"]],
  ["vector-to-all-vector", ["vector", "all-vector"]],
  ["words-to-all-words", ["words", "all-words"]],
  ["hand-to-all-vector", ["hand", "all-vector"]],
  ["hand-to-all-words", ["hand", "all-words"]],
]);
const preparedComparisons = new Map([
  ...mixedComparisons,
  ["vector-inputs", ["plain", "vector-inputs"]],
  ["inputs-gp-store", ["plain", "inputs-gp-store"]],
  ["vector-inputs-vs-loads", ["vector-loads", "vector-inputs"]],
  ["inputs-vs-vector", ["vector-inputs", "inputs-gp-store"]],
  ["inputs-vs-gp", ["gp-loads", "inputs-gp-store"]],
  ["inputs-gp-store-hand", ["hand", "inputs-gp-store"]],
  ["vector-inputs-hand", ["hand", "vector-inputs"]],
  ["simd", ["plain", "simd"]],
  ["all-gp", ["plain", "all-gp"]],
  ["gp-loads-vs-simd", ["simd", "gp-loads"]],
  ["inputs-gp-vs-simd", ["simd", "inputs-gp-store"]],
  ["gp-loads-vs-all", ["all-gp", "gp-loads"]],
  ["inputs-gp-vs-all", ["all-gp", "inputs-gp-store"]],
]);
let pairs = 0;
const prefixWordPairs = new Map();
const prefixKernels = ["pngGraySub", "pngRgbSub", "pngRgbaSub", "pcmStereoDelta", "xorDelta"];
for (const file of readdirSync(receipts)) {
  const match = /^(x64|arm64)-(chacha-(?:rounds|interleave|widths|transpose)|affine-counts(?:-preset)?|buffer-addressing(?:-auto|-preset|-pairs(?:-preset)?)?|(?:byte|lane)-alignment|alignment-(?:anchor|in-place|selected|unary|width)|stream-pairs|stream-ternary(?:-preset|-pipeline|-tile(?:-preset)?)?|stream-outlined|mixed-two-source(?:-inputs)?|masked-mixer(?:-runtime(?:-all)?)?|stream-pipeline(?:-compact)?|stream-tiles|stream-tile-preset|batch-single(?:-refine|-misses)?|word-captures|word-capture-stages|word-lane-algebra|generic-(?:unsigned|ordered|bitmasks)|adler-(?:groups|pairwise|pair-weights|scan|word-locals|bounded-dot|word-group|word-batch|word-wide|bulk-copy|indexed-copy|narrow-reductions|factor-weights)|zlib-forward|signed-byte-dots|native-byte-differences|word-popcount-(?:loads|shuffle)|horizontal-extrema(?:-swar)?|wide-sign-counts|word-sign-loop|equal-(?:(?:input|indexed|bitwise)-maps|mask-trees|wide-words|indexed-(?:cursors|selected|native-layout|swar(?:-bulk)?)|cursor-swar|bitwise-swar)|word-(?:scratch-cohort|unary-stream|permutation-stream|indexed-stream)|word-midpoints|word-residuals(?:-select)?|raster-(?:comparison|auto-(?:mixed|early|batch))|image-moments|word-shifts|word-gain|word-widened-gain|range-shifts|wrapping-shifts|saturating-gain|bitmap-map-count(?:-word|-byte)?|stereo-(?:byte|halfword)-stores|native-stereo-shuffles|native-channel-interleave|native-quad-channels|native-magnitude(?:-compose)?|map-fingerprint-rotations|map-forward-windows(?:-tuned)?|word-stride4-gather|channel-shuffle|lane-memory|lane-shuffle-share|prefix-carry(?:-mutable|-words)?|word-map-scratch|word-(?:grouped|wide)-popcount|word-wide-popcount-schedule|(?:word-)?constant-byte-pairs|constant-byte-dot-scratch|(?:(?:adler|strict|guarded|constant)-)?byte-dots|(?:constant|biased)-halfword-dots|(?:shifted-)?narrow-words|q15-(?:words|stereo)|weighted-average|flac-pack(?:12|-even|-words|-all|-crc(?:-mixed|-copy(?:-schedule|-split|-entry)?)?)|flac-word-reduce|widened-(?:arithmetic|paired-products|words)|signed-uniform-saturation|uniform-clamp-levels|word-predicate-counters|reverse-(?:word-)?bulk|(?:word-)?pattern-fill)-(?:([a-z0-9-]+)-(node|bun)|(wago))-forward-(\d+)\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  pairs++;
  const [, arch, suite, profile, js, wago, bytes] = match;
  const profiles = suiteProfiles[suite];
  const equalInputMaps = suite.startsWith("equal-");
  const maskKernels = suite === "equal-mask-trees" ? ["composite", "maskedChange"] :
    suite === "equal-wide-words" ? ["unmaskedChanges", "compositeChanges"] : undefined;
  const size = Number(bytes);
  const maskedAll = suite === "masked-mixer-runtime-all";
  const maskedRuntime = maskedAll || suite === "masked-mixer-runtime";
  const masked = maskedRuntime || suite === "masked-mixer";
  const mixed = masked || suite === "mixed-two-source" || suite === "mixed-two-source-inputs";
  const comparisons = maskedAll ? maskedAllComparisons : maskedRuntime ? maskedRuntimeComparisons : masked ? maskedComparisons :
    suite === "mixed-two-source-inputs" ? preparedComparisons : mixedComparisons;
  const mixedKernel = maskedRuntime ? "maskedRuntimeFingerprint" : masked ? "maskedFingerprint" : "saltedFinalize";
  const emit = row => {
    const json = JSON.stringify(row);
    if (mixed) mixedRows.push(json);
    else console.log(json);
  };
  if (mixed) {
    const key = `${suite}/${arch}/${size}`;
    if (!mixedPairs.has(key)) mixedPairs.set(key, new Set());
    const pair = wago ? wago : `${js}/${profile}`;
    const present = mixedPairs.get(key);
    assert.ok(!present.has(pair), key + "/" + pair);
    present.add(pair);
  }
  const byteDifferences = suite === "native-byte-differences";
  const constantPairs = suite.endsWith("constant-byte-pairs");
  const byteDotScratch = suite === "constant-byte-dot-scratch";
  const constantDots = byteDotScratch || suite === "constant-byte-dots" || suite === "signed-byte-dots" || byteDifferences || constantPairs;
  const groupedPopcounts = suite === "word-grouped-popcount" || suite.startsWith("word-wide-popcount");
  const stereoStores = suite === "stereo-byte-stores" || suite === "stereo-halfword-stores";
  const laneMemory = suite === "lane-memory" || suite === "lane-shuffle-share";
  const prefixCarry = suite === "prefix-carry" || suite === "prefix-carry-mutable" || suite === "prefix-carry-words";
  const wordRouting = prefixCarry || laneMemory || suite === "channel-shuffle" || suite === "word-stride4-gather";
  const magnitude = suite.startsWith("native-magnitude");
  const rotatedFingerprint = suite === "map-fingerprint-rotations";
  const forwardedWindows = suite.startsWith("map-forward-windows");
  const shortBitmap = suite === "bitmap-map-count-byte" && size < 1024;
  const indexedWord = suite === "word-indexed-stream";
  const permutation = suite === "word-permutation-stream";
  const wordUnary = suite === "word-unary-stream" || indexedWord || permutation;
  const residuals = suite.startsWith("word-residuals") || suite === "word-gain" || suite === "word-widened-gain" || suite === "word-shifts";
  const predicateCounters = suite === "word-predicate-counters";
  const rangeShifts = suite === "range-shifts";
  const wrappingShifts = suite === "wrapping-shifts";
  const saturatingGain = suite === "saturating-gain";
  const raster = suite.startsWith("raster-") || suite === "image-moments";
  const genericLanes = suite.startsWith("generic-");
  const calls = Math.floor(((masked || raster || genericLanes || suite.startsWith("horizontal-extrema") || residuals || rangeShifts || suite === "word-midpoints" || suite === "word-scratch-cohort" || wordUnary) ? 4194304 : shortBitmap ? 2097152 :
    (magnitude || rotatedFingerprint || wordRouting || maskKernels || suite.startsWith("equal-bitwise-") || suite === "native-stereo-shuffles" || suite === "native-channel-interleave" || suite === "native-quad-channels" || stereoStores) ? 8388608 : constantDots || groupedPopcounts ? 16777216 : 33554432) / size);
  const engine = wago || (js === "node" ? "v8" : "jsc");
  const compact = suite === "stream-pipeline-compact";
  const byteDots = byteDotScratch || suite.endsWith("byte-dots") || byteDifferences || constantPairs;
  const halfwordDots = suite.endsWith("-halfword-dots") || suite.endsWith("narrow-words") || suite.startsWith("q15-") ||
    suite.startsWith("widened-") || suite === "signed-uniform-saturation" || suite === "uniform-clamp-levels";
  const guardedDots = suite === "guarded-byte-dots";
  const strictDots = suite === "strict-byte-dots" || guardedDots;
  const adler = suite.startsWith("adler-") || suite === "zlib-forward";
  const bufferPreset = suite.startsWith("buffer-addressing") && suite.endsWith("-preset");
  const ternaryRoot = suite.startsWith("stream-ternary") ? process.env.AS_SIMD_TERNARY_MODULES : undefined;
  const fingerprintRoot = rotatedFingerprint ? process.env.AS_SIMD_ROTATED_FINGERPRINT_ROOT : undefined;
  const extremaRoot = suite.startsWith("horizontal-extrema") && process.env.AS_SIMD_EXTREMA_INDEXED === "1"
    ? join("build", suite + "-indexed") : undefined;
  const unaryRoot = wordUnary ? process.env.AS_SIMD_UNARY_MODULES : undefined;
  const compareRoot = ternaryRoot ?? fingerprintRoot ?? extremaRoot ?? unaryRoot ??
    (equalInputMaps ? process.env.AS_SIMD_EQUAL_INPUT_MODULES : undefined);
  const dir = masked ? join("build", suite, arch, engine) : mixed ? join("build/alu-mix/two-source", arch, engine) : compareRoot ? join(compareRoot, arch, engine) :
    byteDots ? join("build", strictDots || constantDots ? suite : "byte-dots", arch, engine) :
    bufferPreset ? join("build", suite.slice(0, -"-preset".length), "preset") :
    suite.startsWith("word-capture") ? join("build/word-captures", arch) :
    suite === "word-lane-algebra" || suite === "adler-groups"
      ? join("build", suite, arch) : join("build",
        suite.startsWith("buffer-addressing") && suite !== "buffer-addressing-pairs" ? "buffer-addressing" :
          suite === "stream-tile-preset" ? "stream-tiles" : compact ? "stream-pipeline" :
          suite === "stream-ternary-preset" ? "stream-ternary" :
          suite === "batch-single-refine" ? "batch-single" :
          suite === "chacha-interleave" ? "chacha-rounds" : suite, arch, engine);
  const moduleHash = profile => hash(join(dir, (adler ? "app-" : byteDots ? "dot-" : "") + profile + ".wasm"));
  const anchor = suite === "alignment-anchor";
  const inPlace = suite === "alignment-in-place";
  const selected = suite === "alignment-selected" || suite === "alignment-width";
  const unary = suite === "alignment-unary";
  const expectedPhase = masked ? phase ?? 0 : mixed ? 0 : phase;
  const phased = mixed || anchor || inPlace || selected || unary || rotatedFingerprint || forwardedWindows ||
    suite === "adler-factor-weights" && phase !== undefined ||
    suite.startsWith("stream-ternary-tile") || suite === "native-magnitude-compose" || equalInputMaps ||
    suite === "word-scratch-cohort" || wordUnary || residuals || predicateCounters || byteDotScratch || wrappingShifts ||
    rangeShifts || saturatingGain || raster || genericLanes || suite.endsWith("-alignment");
  const outputAlias = inPlace ? "first-input" : process.env.AS_SIMD_OUTPUT_ALIAS;
  const inputAlias = equalInputMaps ? process.env.AS_SIMD_INPUT_ALIAS : undefined;
  if (anchor) assert.ok(Number.isInteger(skew) && skew >= 0 && skew < 16 &&
    Number.isInteger(phase) && phase >= 0 && phase < 64);
  const outputPhase = anchor ? (phase + skew + size * 3) & 63 : undefined;
  const bufferKernels = suite.startsWith("buffer-addressing") && !bufferPreset;
  const indexedKernels = indexedWord ? ["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias"] :
    permutation ? ["swapRedBlue", "moveAlphaToEnd", "separateStereoBytes"] : undefined;
  if (indexedWord && indexedKernels && process.env.AS_SIMD_INDEXED_NATIVE === "1") indexedKernels.push("pcmMix", "bitmapDifference", "raidParity");
  const kernels = indexedKernels?.length ?? maskKernels?.length ?? (laneMemory ? 2 : prefixCarry ? 5 : raster ? 1 : forwardedWindows ? 3 : ["adler-word-group", "adler-word-batch", "adler-word-wide", "adler-bulk-copy", "adler-indexed-copy", "adler-narrow-reductions", "adler-factor-weights", "weighted-average"].includes(suite) ? 2 : adler || suite.startsWith("flac-") || suite.startsWith("chacha-") || mixed ? 1 : suite === "wide-sign-counts" || suite === "word-sign-loop" || rotatedFingerprint || suite === "word-stride4-gather" || suite === "native-quad-channels" || stereoStores || guardedDots || suite === "signed-byte-dots" || byteDifferences ? 2 : (magnitude || suite.startsWith("horizontal-extrema") || constantPairs || wrappingShifts || rangeShifts || suite === "widened-paired-products" || suite === "word-shifts" || equalInputMaps || suite.startsWith("word-popcount-") || suite.startsWith("bitmap-map-count") || suite === "word-map-scratch" || groupedPopcounts || suite.startsWith("stream-ternary")) ? 3 : constantDots || bufferKernels || suite === "native-channel-interleave" ? 5 :
    inPlace || selected ? 10 : suite === "lane-alignment" || anchor || suite === "word-residuals-select" ? 6 :
    predicateCounters || residuals || saturatingGain || genericLanes || suite === "word-midpoints" || suite === "channel-shuffle" || suite === "native-stereo-shuffles" || byteDots || halfwordDots || unary || suite.startsWith("affine-counts") || suite === "byte-alignment" || suite.startsWith("reverse-") || suite.endsWith("pattern-fill") ? 4 : 24);
  const [forward, reverse] = [file, file.replace(/-forward-(\d+\.jsonl(?:\.gz)?)$/, "-reverse-$1")].map(read);
  assert.equal(forward.length, kernels * (wago ? profiles.length : 1));
  assert.equal(forward.length, reverse.length);
  if (suite === "prefix-carry-words") {
    const pair = `${size}/${wago ? "wago" : `${js}/${profile}`}`;
    if (!prefixWordPairs.has(arch)) prefixWordPairs.set(arch, new Set());
    const captured = prefixWordPairs.get(arch);
    assert.ok(!captured.has(pair), `duplicate prefix timing pair ${arch}/${pair}`);
    captured.add(pair);
    for (const rows of [forward, reverse]) {
      const expected = wago ? prefixKernels.flatMap(kernel => profiles.map(p => `${kernel}/${p}`)) : prefixKernels;
      assert.deepEqual(new Set(rows.map(row => wago ? `${row.kernel}/${row.name}` : row.name)), new Set(expected));
    }
  }
  if (maskKernels) for (const rows of [forward, reverse])
    assert.deepEqual(new Set(rows.map(row => wago ? row.kernel : row.name)), new Set(maskKernels));
  if (indexedKernels) for (const rows of [forward, reverse])
    assert.deepEqual(new Set(rows.map(row => wago ? row.kernel : row.name)), new Set(indexedKernels));
  if (wago) {
    if (mixed || raster || genericLanes || suite === "chacha-widths" || suite === "chacha-transpose" || forwardedWindows) {
      for (const order of ["forward", "reverse"]) {
        const snapshot = JSON.parse(readFileSync(join(receipts, `${arch}-${suite}-wago-${order}-${size}-host.json`), "utf8"));
        assert.ok(snapshot.cpu && Number.isFinite(Date.parse(snapshot.started)));
      }
    }
    const key = row => `${row.kernel}/${row.name}`;
    const sampleCalls = suite.startsWith("chacha-") ? Math.min(calls, 32768) : calls;
    for (const rows of [forward, reverse]) assert.equal(new Set(rows.map(key)).size, rows.length);
    const hashes = new Map(profiles.map(p => [p, moduleHash(p)]));
    for (const a of forward) {
      const b = reverse.find(row => key(row) === key(a));
      for (const [row, order] of [[a, "forward"], [b, "reverse"]]) {
        assert.equal(row.order, order);
        assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
        assert.equal(row.wagoRevision, raster
          ? "40aa8e2f4d6be40040bc2dca142cf85482c389a0"
          : "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.inputSha256, inputHash);
        if (mixed) assert.equal(row.kernel, mixedKernel);
        if (phased) assert.equal(row.bufferPhase, expectedPhase);
        if (anchor) assert.equal(row.outputPhase, outputPhase);
        if (inPlace || selected || unary) assert.equal(row.outputAlias, outputAlias);
        if (equalInputMaps) assert.equal(row.inputAlias, inputAlias);
        if (suite === "equal-wide-words") assert.equal(row.inputSpans, 4);
        if (maskedRuntime) assert.equal(row.inputSpans, 3);
        assert.ok(hashes.has(row.name));
        assert.equal(row.sha256, hashes.get(row.name));
        assert.equal(row.size, size);
        assert.equal(row.calls, sampleCalls);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      const bytes = laneMemory && a.kernel === "rgbToRgbx" ? size * 3 / 4 : size;
      emit({ arch, suite, engine, size, profile: a.name, kernel: a.kernel,
        inputPhase: phased ? expectedPhase : undefined, outputPhase, inputAlias,
        rate: throughput(bytes, sampleCalls, 1e9, a.medianNS, b.medianNS) });
    }
  } else {
    const pairPreset = suite === "stream-pairs" && arch === "arm64" && engine === "v8";
    const ternaryPreset = suite === "stream-ternary-preset" ||
      (suite === "stream-ternary" && arch === "arm64" && engine === "v8");
    const signHand = suite === "word-sign-loop" && ["lanes-hand", "end-hand"].includes(profile);
    const chachaPair = suite === "chacha-widths" ? {
      "blocks4-hand": ["hand4", "blocks4"],
      "blocks4x2-hand": ["hand4x2", "blocks4x2"],
    }[profile] ?? ["interleave", profile] :
      suite === "chacha-transpose" ? (profile === "preferred-hand" ? ["hand", "preferred"] : ["interleave", profile]) :
        undefined;
    const windowPair = forwardedWindows ? {
      "selected-hand": ["hand8", "selected"],
      "selected-control": ["control", "selected"],
    }[profile] ?? ["plain", profile] : undefined;
    const adlerPair = suite === "adler-narrow-reductions" ? {
      mixed: ["mix-control", "mixed"], vector: ["vector-control", "vector"],
      crossover: ["vector", "mixed"], "mixed-plain": ["plain", "mixed"], "mixed-hand": ["hand", "mixed"],
    }[profile] : suite === "adler-factor-weights" ? {
      "factor-mixed": ["mixed", "factor-mixed"], "factor-vector": ["vector", "factor-vector"],
      "factor-crossover": ["factor-vector", "factor-mixed"],
      "factor-vector-default": ["control", "factor-vector"],
      "factor-mixed-default": ["control", "factor-mixed"],
      "factor-plain": ["plain", engine === "jsc" ? "factor-mixed" : "factor-vector"],
      "factor-hand": ["hand", engine === "jsc" ? "factor-mixed" : "factor-vector"],
    }[profile] : suite === "adler-word-wide" && ["auto-plain", "auto-hand"].includes(profile)
      ? [profile.slice(5), "auto"] : undefined;
    const mixedPair = chachaPair ?? windowPair ?? adlerPair ?? (suite === "word-residuals-select" &&
      ["native", "auto-plain"].includes(profile) ? ["plain", profile === "native" ? "native" : "auto"] :
      profile === "auto-mixed-hand" && raster ? ["hand", "auto-mixed"] :
      profile === "auto-mixed" && raster ? ["auto", profile] :
      raster && (profile.startsWith("auto-early") || profile === "auto-batch" || profile === "gp-batch") ? ["auto-mixed", profile] :
      raster ? [profile.startsWith("gp-") || profile === "sparse" ? "hand" : "plain", profile] :
      genericLanes ? profile === "native" ? ["plain", "native"] : [profile === "auto" ? "control" : profile.slice(5), "auto"] :
      mixed ? comparisons.get(profile) :
      (suite === "stream-ternary-tile-preset" || equalInputMaps) && profile === "auto-plain" ? ["plain", "auto"] :
      (rotatedFingerprint || wordUnary) && ["auto-plain", "auto-hand"].includes(profile) ? [profile.slice(5), "auto"] :
      predicateCounters && profile === "auto-plain" ? ["plain", "auto"] :
      suite === "horizontal-extrema" && ["four-hand", "four-plain"].includes(profile)
        ? [profile.slice("four-".length), "four"] :
        suite === "horizontal-extrema-swar" && ["direct32-plain", "direct32-hand", "direct32-simd"].includes(profile)
          ? [profile.slice("direct32-".length), "direct32"] : undefined);
    assert.ok(mixedPair || (profiles.includes(profile) && (profile !== "control" || laneMemory || prefixCarry)) || signHand ||
      ((equalInputMaps || suite === "word-midpoints" || residuals || byteDotScratch || wrappingShifts || rangeShifts || saturatingGain) && profile === "auto-hand") ||
      ((suite === "word-constant-byte-pairs" || byteDotScratch || suite === "bitmap-map-count-word") && profile === "private") ||
      (pairPreset && ["auto", "auto-hand", "control-repeat"].includes(profile)) ||
      ((ternaryPreset || suite === "stream-ternary-tile-preset") && ["auto", "auto-hand"].includes(profile)) ||
      (suite === "chacha-interleave" && profile === "interleave-hand"));
    if (mixed) assert.ok(mixedPair, profile);
    const comparison = mixedPair ?? (prefixCarry && (profile === "mixed" || profile === "vector") ?
      [profile === "mixed" ? "hand" : "vector", "mixed"] :
      laneMemory || prefixCarry ? [profile, "auto"] : signHand ? ["hand", profile.slice(0, -"-hand".length)] :
      suite === "zlib-forward" ? [profile, "swar-auto"] :
      suite === "flac-pack-crc" ? (profile === "words" ? ["words-control", "words"] :
        profile === "auto" ? ["control", "auto"] : [profile, "auto"]) :
      profile === "private" && suite !== "word-scratch-cohort" ? ["auto", "private"] :
      suite === "affine-counts-preset" ? ["handwide", profile] :
      strictDots ? ["relaxed", profile] : compact ? ["pipeline4", profile] :
      rangeShifts ? (profile === "word" ? ["word-control", "word"] : [profile === "auto-hand" ? "hand" : "plain", "auto"]) :
      profile === "auto-hand" ? [wrappingShifts || saturatingGain ? "hand-auto" : "hand", byteDotScratch ? "private" : "auto"] :
      profile === "interleave-hand" ? ["two", "interleave"] :
      [suite === "adler-word-group" && profile === "mixed" ? "mix-control" : "control",
        profile === "control-repeat" ? "control" : profile]);
    const hashes = comparison.map(moduleHash);
    for (const rows of [forward, reverse]) assert.equal(new Set(rows.map(row => row.name)).size, rows.length);
    for (const a of forward) {
      const b = reverse.find(row => row.name === a.name);
      for (const [row, orderHashes] of [[a, hashes], [b, [...hashes].reverse()]]) {
        if (mixed) assert.equal(row.name, mixedKernel);
        assert.equal(row.arch, arch);
        assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
        if (byteDots && suite !== "signed-byte-dots" && !byteDotScratch && !byteDifferences && !constantPairs && engine === "jsc")
          assert.equal(row.jscWasmRelaxedSIMD, "1");
        assert.equal(row.inputSha256, inputHash);
        if (phased) assert.deepEqual(row.bufferPhases, expectedPhase === undefined ? undefined : [expectedPhase, expectedPhase]);
        if (anchor) assert.deepEqual(row.outputPhases, [outputPhase, outputPhase]);
        if (inPlace || selected || unary) assert.equal(row.outputAlias, outputAlias);
        if (equalInputMaps) assert.equal(row.inputAlias, inputAlias);
        if (suite === "equal-wide-words") assert.equal(row.inputSpans, 4);
        if (maskedRuntime) assert.equal(row.inputSpans, 3);
        assert.deepEqual(row.moduleSha256, orderHashes);
        assert.equal(row.length, size);
        assert.equal(row.callsPerRound, calls);
        if (mixed) assert.ok(row.samples.every(sample => sample.length === 2 &&
          sample.every(ms => Number.isFinite(ms) && ms > 0)));
        assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
      }
      const bytes = laneMemory && a.name === "rgbToRgbx" ? size * 3 / 4 : size;
      const [baseline, rate] = [0, 1].map(i => throughput(bytes, calls, 1000,
        median(a.samples.map(pair => pair[i])), median(b.samples.map(pair => pair[1 - i]))));
      emit({ arch, suite, engine, size, profile, kernel: a.name,
        inputPhase: phased ? expectedPhase : undefined, outputPhase, inputAlias,
        baselineProfile: suite === "prefix-carry-words" ? comparison[0] : mixedPair?.[0],
        candidateProfile: suite === "prefix-carry-words" ? comparison[1] : undefined, baseline, rate });
    }
  }
}
for (const [key, found] of mixedPairs) {
  const expected = new Set(["wago"]);
  const comparisons = key.startsWith("masked-mixer-runtime-all/") ? maskedAllComparisons :
    key.startsWith("masked-mixer-runtime/") ? maskedRuntimeComparisons :
    key.startsWith("masked-mixer/") ? maskedComparisons :
    key.startsWith("mixed-two-source-inputs/") ? preparedComparisons : mixedComparisons;
  for (const engine of ["node", "bun"]) for (const profile of comparisons.keys())
    expected.add(`${engine}/${profile}`);
  assert.deepEqual(found, expected, key + " paired capture");
}
for (const row of mixedRows) console.log(row);
for (const [arch, captured] of prefixWordPairs) {
  const comparisons = suiteProfiles["prefix-carry-words"].filter(profile => profile !== "auto");
  const expected = [65536, 1048576].flatMap(size => [`${size}/wago`, ...["node", "bun"].flatMap(js =>
    comparisons.map(profile => `${size}/${js}/${profile}`))]);
  assert.deepEqual(captured, new Set(expected), `incomplete prefix timing capture for ${arch}`);
}
assert.ok(pairs, "No tiled stream timing pairs found");
