import { scheduleBlakeColumns, scheduleBlakePairedColumns, scheduleBlakeScalarBatches, scheduleBlakeWholeBatch } from "./blake-columns.js";
import { scheduleSupplementaryUtf } from "./utf-supplementary.js";
import { preserveUtfLeadingHelper } from "./utf-supplementary-encode.js";
import { LaneComparisons } from "./vector-range.js";
import { scheduleUtfSwarTranscode } from "./utf-swar-transcode.js";
import { scheduleUtf16Length } from "./utf-length.js";
import { scheduleJsonEscapeResume, schedulePackedJsonStrings } from "./packed-json-strings.js";
import { scheduleBoundedCopies } from "./clean-copy-runs.js";
import { isJsonStringWordSchedule, lowerJsonStringWords } from "./json-string-words.js";
import { scheduleJsonStructural } from "./json-structural.js";
import { isPackedIntervalSchedule, schedulePackedIntervals } from "./packed-interval-scans.js";
import { packShortRangePrefixes } from "./packed-range-prefix.js";
import { scheduleJsonShortKeys } from "./json-short-keys.js";
import { scheduleRepeatedScanExits } from "./repeated-scan-exit.js";
import { scheduleJsonEscapes } from "./json-escapes.js";
import { fuseHexQuartets } from "./hex-quartets.js";
import { scheduleJsonStringEvents } from "./json-string-events.js";
import { scheduleJsonCloseRuns } from "./json-close-runs.js";
import { fuseFlacCopyCrc } from "./flac-copy-crc.js";
import { preserveFunctions } from "./no-inline.js";
import { isolateSourceFunctions } from "./function-isolation.js";
import { specializeMulAddHigh } from "./mul-add-high.js";
import { fp4Source, specializeFp4PairTable } from "./fp4.js";
import { specializeFloatDecodePairs } from "./float-decode-pairs.js";
import { specializeNibbleDecodePairs } from "./nibble-decode-pairs.js";
import { packPoly1305Words } from "./poly1305-words.js";
import { packChaChaStream } from "./chacha20-stream.js";
import { prepareChaChaPoly } from "./chacha20-poly1305.js";
import { ShuffleWidener, UpperLaneInterleaver } from "./shuffle-widen.js";
import { CopyChecksums } from "./copy-checksum.js";
import { PackedSamples } from "./packed-samples.js";
import { VectorMapFusion } from "./map-fusion.js";
import { CursorMapFusion } from "./cursor-map-fusion.js";
import { QwordConstantProducts } from "./native-integer-affine.js";
import { exposeNativeRecordMasks, sparseRecordSchedule } from "./native-record-count.js";
import { foldDecimalDigits } from "./decimal-digits.js";
import { weightedBytesEnabled } from "./weighted-sum.js";
import { firRollingWidth, i64ProductProfile, integerFloatComparisonsMode, integerProductFactoring, laneIntervalMode, maskedRecordSchedule, qwordConstantSchedule, simdTarget, targetScheduleEnabled, weightedSumsEnabled, wideIntrinsicsEnabled, wordProfileEnabled, wordScratchMode } from "./target.js";
import { exposeProductInputs, mixedRuntimeShiftMode } from "./mixed-lanes.js";
import { exposeFirWeights, firRollingWeightMode } from "./fir-stream.js";
import { rewriteScalarByteLoops } from "./scalar-byte-loops.js";
import { FloatComparisons } from "./float-compare.js";
import { fuseExposedIntervals } from "./lane-intervals.js";
import { WordScanFusion, wordScanSetting } from "./word-scan-fusion.js";
import { BatchByteCounts, byteBatchSchedule, WordByteReduction } from "./word-byte-reduction.js";
import { FieldAccessors, FieldCopies } from "./field-copy.js";
import { Transform } from "assemblyscript/dist/transform.js";
import binaryen from "assemblyscript/binaryen";
import { hoistLoopConstants } from "./loop-constants.js";
import { channelBiasMode, exposeChannelBiasInputs } from "./saturated-bias.js";
import { exposeLanePopcountInputs, PackedPopcountSchedule, popcountLoadSchedule } from "./lane-popcount.js";
import { VectorOptimizer } from "./optimizer.js";
import { NaNMasks } from "./nan-mask.js";
import { ModularLanes } from "./modular-lanes.js";
import { byteFloatBlendEnabled, floatBlendSchedule } from "./float-blend.js";
import { exposeFloatInputs } from "./float-reciprocal.js";
import { interleaveRoundBlocks } from "./interleave-round-blocks.js";
import { SparseCounts, optimizeSparseFunctions } from "./sparse-counts.js";
import { foldScalarRotations, optimizeSwarExpressions } from "./swar.js";
import { PackedByteMaps } from "./nibble-tables.js";
import { PackedByteStores } from "./packed-byte-stores.js";
import { BaseByteDots, StrictByteDots, strictByteDotSchedule } from "./dot-product.js";
import { localizeWordScratch, privatizeWordScratch } from "./word-scratch.js";
import { shareNibbleWindows } from "./nibble-windows.js";
import { lowerUtfValidatorWords, matchedValidators, specializeUtfValidatorTiles, utfWordSchedule } from "./utf-validator.js";
import { mergeChunkCarries } from "./chunk-carry.js";
import { tunedAsciiRuns, tunedX64Validator } from "./ascii-runs.js";
import { GuardedTransitions } from "./guarded-transitions.js";
import { FullMaskTests, SelectedMaskTests, SignTests } from "./threshold-reduction.js";
import { RecordEqualityBatches } from "./unroll.js";
import { initializeVectorDefaults, injectPortableVectors } from "./v128.js";
import { insertJSONEscapeCopyIntrinsic, insertWideIntrinsicKernels, } from "./wide-intrinsics.js";
const CLEANUP_PASSES = [
    "precompute",
    "optimize-instructions",
    "local-cse",
    "code-folding",
    "dce",
    "vacuum",
];
const EXPOSE_PASSES = [
    "inlining",
    "remove-unused-brs",
    "merge-blocks",
    "simplify-locals",
    "vacuum",
];
function indexedCopySchedule(speedBuild) {
    const setting = process.env["AS_SIMD_INDEXED_COPY_CHECKSUM"];
    if (setting === "1" || setting === "paired")
        return setting;
    if (setting !== undefined || !speedBuild || simdTarget() !== "arm64")
        return;
    const engine = process.env["AS_SIMD_ENGINE"];
    if (engine === "wago")
        return "paired";
    if (engine === "v8" || engine === "jsc")
        return "1";
    return undefined;
}
export default class AsSimdTransform extends Transform {
    fieldAccessors = new FieldAccessors();
    fallbackSources = 0;
    outlinedHelpers = [];
    isolatedJsonSources = [];
    wordScratchPreset;
    sampledWordEquality = false;
    afterParse(parser) {
        this.isolatedJsonSources = [];
        this.fieldAccessors = new FieldAccessors();
        this.fallbackSources = 0;
        this.outlinedHelpers = [];
        this.wordScratchPreset = undefined;
        this.sampledWordEquality = false;
        if (process.env["AS_SIMD_AUTO_INJECT"] === "0")
            return;
        const options = this.program.options;
        const engine = process.env["AS_SIMD_ENGINE"];
        const arm64 = simdTarget() === "arm64";
        const armJs = arm64 && (engine === "v8" || engine === "jsc");
        const x64Js = simdTarget() === "x64" && (engine === "v8" || engine === "jsc");
        const serialMemory = process.env["AS_SIMD_OPTIMIZE"] !== "0" && !options.isWasm64 &&
            !options.hasFeature(2048) &&
            !options.hasFeature(32) && !options.hasFeature(32768) &&
            !options.sharedMemory;
        const privateMemory = serialMemory && !options.globalAliases?.size;
        const canSpecialize = privateMemory && options.hasFeature(16);
        const speedProfile = options.optimizeLevelHint >= 3 && options.shrinkLevelHint === 0;
        const flacAliases = !options.globalAliases?.size ||
            (options.globalAliases.size === 1 && options.globalAliases.get("HAND") === "0");
        const flacCopy = process.env["AS_SIMD_FLAC_COPY_CRC"] ?? (armJs || x64Js ? "1" : "0");
        if (serialMemory && options.hasFeature(16) && flacAliases && speedProfile &&
            (flacCopy === "1" || flacCopy === "words" || flacCopy === "late" || flacCopy === "split" || flacCopy === "entry"))
            this.outlinedHelpers = fuseFlacCopyCrc(parser, flacCopy, options.globalAliases?.get("HAND") === "0");
        const mulAddHigh = process.env["AS_SIMD_XJB_DECIMAL_CARRY"];
        const tunedMulAddHigh = mulAddHigh === undefined && simdTarget() === "x64" &&
            (engine === "v8" || engine === "jsc" || engine === "wago");
        if (privateMemory && speedProfile && (mulAddHigh === "1" || tunedMulAddHigh) &&
            specializeMulAddHigh(parser, mulAddHigh === "1" ? undefined : 10n) &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] specialized high-word multiply-adds by small constants");
        }
        const x64Aead = speedProfile && simdTarget() === "x64" && (engine === "v8" || engine === "jsc" || engine === "wago");
        const defaultPoly = x64Aead ? "1" : speedProfile && armJs ? (engine === "v8" ? "pair" : "pair-large") : "0";
        const polyWords = process.env["AS_SIMD_POLY1305_WORDS"] ?? defaultPoly;
        const polyPairMinimum = polyWords === "pair" ? 128 : polyWords === "pair-large" ? 1024 : 0;
        const chachaStream = process.env["AS_SIMD_CHACHA20_STREAM"] ?? (x64Aead ? "row-tail" : speedProfile && armJs ? "1" : "0");
        const packedChaCha = chachaStream === "1" || chachaStream === "row-tail";
        const bulkMemory = options.hasFeature(8);
        const tunedAead = speedProfile && (polyWords === "1" || polyPairMinimum > 0) && packedChaCha &&
            (armJs || ((x64Aead || arm64 && engine === "wago") && bulkMemory));
        const openSchedule = process.env["AS_SIMD_AEAD_OPEN"] ?? (tunedAead ? "interleave-tail" : undefined);
        const openMode = openSchedule === "serial" || openSchedule === "serial-tail" ||
            openSchedule === "interleave" || openSchedule === "interleave-tail"
            ? openSchedule : undefined;
        const sealSchedule = process.env["AS_SIMD_AEAD_SEAL"] ?? (tunedAead ? "interleave" : undefined);
        const sealMode = sealSchedule === "serial" || sealSchedule === "interleave" ? sealSchedule : undefined;
        const aeadDispatch = process.env["AS_SIMD_AEAD_DISPATCH"] ?? (tunedAead && bulkMemory ? "copy" : "inner");
        const aeadGroups = process.env["AS_SIMD_AEAD_GROUPS"] ?? (x64Aead ? (engine === "jsc" ? "row2" : "split") : undefined);
        const aeadPipeline = canSpecialize && (openMode || sealMode)
            ? prepareChaChaPoly(parser, openMode, sealMode, polyWords === "factored" || engine === "wago", aeadDispatch === "guard" || aeadDispatch === "copy" ? aeadDispatch : "inner", aeadGroups === "split" || aeadGroups === "pair" || aeadGroups === "row2" ? aeadGroups : "legacy") : undefined;
        if (privateMemory && (polyWords === "1" || polyWords === "factored" || polyPairMinimum > 0) &&
            packPoly1305Words(parser, polyWords === "factored" || engine === "wago", polyPairMinimum) &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] packed Poly1305 products into 26-bit limbs");
        }
        if (canSpecialize && packedChaCha && packChaChaStream(parser, chachaStream === "row-tail") &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] packed four ChaCha20 blocks into SIMD lanes");
        }
        if (aeadPipeline?.() && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            if (openMode)
                console.error(`[as-simd] scheduled ChaCha20-Poly1305 open with ${openMode} work`);
            if (sealMode)
                console.error(`[as-simd] scheduled ChaCha20-Poly1305 seal with ${sealMode} work`);
        }
        const defaultIntervalSchedule = speedProfile
            ? armJs && engine === "v8" ? "page-once"
                : simdTarget() === "x64" && engine === "wago" ? "page-pair-once" : undefined
            : undefined;
        const packedIntervalSchedule = process.env["AS_SIMD_JSON_DIGITS"] ?? defaultIntervalSchedule;
        if (canSpecialize && isPackedIntervalSchedule(packedIntervalSchedule) &&
            schedulePackedIntervals(parser, packedIntervalSchedule) &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error("[as-simd] scheduled SIMD checks after packed interval scans");
        if (canSpecialize && process.env["AS_SIMD_JSON_SHORT_KEYS"] === "1" &&
            scheduleJsonShortKeys(parser) && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error("[as-simd] packed common short JSON keys");
        const jsonCloseRuns = process.env["AS_SIMD_JSON_CLOSE_RUNS"];
        if (canSpecialize && (jsonCloseRuns === "run" || jsonCloseRuns === "word") &&
            scheduleJsonCloseRuns(parser, jsonCloseRuns === "word") && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error("[as-simd] grouped consecutive JSON closing tokens");
        const jsonEscapes = process.env["AS_SIMD_JSON_ESCAPES"];
        if (canSpecialize && (jsonEscapes === "1" || jsonEscapes === "owned") &&
            scheduleJsonEscapes(parser, jsonEscapes === "owned") && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error(jsonEscapes === "owned"
                ? "[as-simd] batched owned JSON cursor escape decoding" : "[as-simd] packed JSON cursor escape decoding");
        const jsonStringEvents = process.env["AS_SIMD_JSON_STRING_EVENTS"];
        if (canSpecialize && (jsonStringEvents === "pair" || jsonStringEvents === "tail" || jsonStringEvents === "both" ||
            jsonStringEvents === "long" || jsonStringEvents === "long-gp" || jsonStringEvents === "exact" ||
            jsonStringEvents === "resume" || jsonStringEvents === "tiles" || jsonStringEvents === "tiles-gp" ||
            jsonStringEvents === "owned-mask" || jsonStringEvents === "owned-nibbles") &&
            scheduleJsonStringEvents(parser, jsonStringEvents) && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error("[as-simd] scheduled exact JSON cursor string events");
        const utfWords = process.env["AS_SIMD_UTF_SWAR_TRANSCODE"] ?? (arm64 && engine === "wago" ? "bmp-entry" : undefined);
        if (privateMemory && !canSpecialize && speedProfile &&
            (utfWords === "1" || utfWords === "bmp" || utfWords === "bmp-entry" || utfWords === "bmp-heading") &&
            scheduleUtfSwarTranscode(parser, utfWords === "1" ? "supplementary" : utfWords) &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] batched strict UTF transcoding into GP words");
        }
        const jsonStructuralSetting = process.env["AS_SIMD_JSON_STRUCTURAL"];
        const armWago = simdTarget() === "arm64" && engine === "wago";
        const wagoSupplementary = engine === "wago" && (armWago || simdTarget() === "x64") && speedProfile;
        const utfPrefixSetting = process.env["AS_SIMD_UTF_SUPPLEMENTARY"];
        const utfGateSetting = process.env["AS_SIMD_UTF_SUPPLEMENTARY_GATE"];
        const tunedX64Entry = speedProfile && simdTarget() === "x64" && (engine === "v8" || engine === "jsc") &&
            utfPrefixSetting === undefined && utfGateSetting === undefined;
        const utfPrefix = utfPrefixSetting ??
            (armJs ? "hybrid-dot" : wagoSupplementary || tunedX64Entry ? "dot" : "0");
        const x64Wago = simdTarget() === "x64" && engine === "wago";
        const isolateJson = x64Wago && (jsonStructuralSetting === "late-isolated" ||
            jsonStructuralSetting === undefined && speedProfile);
        const jsonStructural = isolateJson ? "late" : jsonStructuralSetting ??
            (speedProfile ? armJs ? engine === "v8" ? "half-tail" : "late" : armWago ? "sparse" : undefined : undefined);
        if (canSpecialize && (jsonStructural === "escapes" || jsonStructural === "bits" ||
            jsonStructural === "classify" || jsonStructural === "sparse" || jsonStructural === "depth" ||
            jsonStructural === "late" || jsonStructural === "lut" || jsonStructural === "half" ||
            jsonStructural === "half-tail" || jsonStructural === "half-prefix" ||
            jsonStructural === "half-prefix-first" || jsonStructural === "half-prefix-select")) {
            const source = scheduleJsonStructural(parser, jsonStructural, armWago);
            if (source.length) {
                if (isolateJson)
                    this.isolatedJsonSources = source.map(owner => owner.internalPath);
                if (process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                    console.error("[as-simd] carried SIMD JSON escape masks across windows");
            }
        }
        const jsonStrings = process.env["AS_SIMD_PACKED_JSON_STRINGS"];
        const jsonEscapeResume = process.env["AS_SIMD_JSON_ESCAPE_RESUME"];
        if (canSpecialize && (jsonEscapeResume === "low" || jsonEscapeResume === "both") &&
            scheduleJsonEscapeResume(parser, jsonEscapeResume) && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error("[as-simd] reused the packed JSON escape classification");
        if (canSpecialize && (jsonStrings === "gp" || jsonStrings === "simd" || jsonStrings === "both" || jsonStrings === "quoted") &&
            schedulePackedJsonStrings(parser, jsonStrings) &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] packed bounds-checked JSON string copies");
        }
        let utfLengthPreset = "0";
        if (speedProfile) {
            if (armJs || (simdTarget() === "arm64" && engine === "wago"))
                utfLengthPreset = "ascii";
            else if (simdTarget() === "x64" && engine === "v8")
                utfLengthPreset = "resume";
            else if (simdTarget() === "x64" && engine === "jsc")
                utfLengthPreset = "outlined";
        }
        const utfLength = process.env["AS_SIMD_UTF16_LENGTH"] ?? utfLengthPreset;
        if (canSpecialize && (utfLength === "seams" || utfLength === "ascii" || utfLength === "resume" ||
            utfLength === "outlined" || utfLength === "outlined-ascii")) {
            const sized = scheduleUtf16Length(parser, utfLength);
            if (utfLength === "outlined" || utfLength === "outlined-ascii")
                this.outlinedHelpers.push(...sized);
            if (sized.length && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error("[as-simd] batched UTF-16 sizing across surrogate boundaries");
        }
        const packing = utfPrefix === "packed" || utfPrefix === "dot" || utfPrefix === "hybrid" ||
            utfPrefix === "hybrid-dot" || utfPrefix === "half" || utfPrefix === "words" ? utfPrefix : undefined;
        const utfGate = utfGateSetting ?? (tunedX64Entry ? "sampled-cold" : undefined);
        const supplementary = packing ? utfGate === "entry" || utfGate === "sampled" || utfGate === "sampled-cold" || utfGate === "probe" ? utfGate : "fused" : utfPrefix === "1" ? "entry" :
            utfPrefix === "reentry" || utfPrefix === "adaptive" || utfPrefix === "fused" ? utfPrefix : "off";
        const fixed = process.env["AS_SIMD_UTF_FIXED_WIDTH"] ?? (armWago && speedProfile ? "three-prefix" : undefined);
        const fixedWidth = fixed === "reload" || fixed === "reuse" || fixed === "three-halves" ||
            fixed === "three-mixed" || fixed === "three-runs" || fixed === "three-early" || fixed === "three-prefix" || fixed === "two" ||
            fixed === "two-mixed" || fixed === "two-window" || fixed === "two-window-mixed" ||
            fixed === "two-window-probe" ? fixed : undefined;
        const fastArmJsc = armJs && engine === "jsc" && options.optimizeLevelHint >= 3 && options.shrinkLevelHint === 0;
        const continuationSetting = process.env["AS_SIMD_UTF_CONTINUATION"] ?? (fastArmJsc ? "adaptive" : "0");
        const continuation = armWago && continuationSetting === "pairwise-adaptive" ? "pairwise-gated" : continuationSetting;
        const continuationSchedule = continuation === "words" || continuation === "mixed" || continuation === "loads" ||
            continuation === "mixed-loads" || continuation === "gate" || continuation === "load-gate" || continuation === "adaptive" ||
            continuation === "pairwise" || continuation === "pairwise-mixed" || continuation === "pairwise-dot" ||
            continuation === "pairwise-adaptive" || continuation === "pairwise-gated"
            ? continuation : undefined;
        const x64VectorEncode = speedProfile && simdTarget() === "x64" && (engine === "jsc" || x64Wago);
        const encodeSetting = process.env["AS_SIMD_UTF_ENCODE_SUPPLEMENTARY"] ??
            (armJs && engine === "v8" && speedProfile ? "entry-sampled" :
                fastArmJsc || (armWago && speedProfile) ? "1" : x64VectorEncode ? "entry-sampled-vector" : "0");
        const encodeSupplementary = encodeSetting === "direct" || encodeSetting === "entry" ||
            encodeSetting === "entry-split" || encodeSetting === "entry-mixed" || encodeSetting === "entry-wrap" ||
            encodeSetting === "entry-resume" || encodeSetting === "entry-resume-call" || encodeSetting === "entry-sampled" ||
            encodeSetting === "entry-sampled-vector" || encodeSetting === "hybrid" || encodeSetting === "hybrid-mul" ? encodeSetting
            : encodeSetting === "1" ? "points" : undefined;
        const defaultGroup = speedProfile && utfPrefixSetting === undefined
            ? armWago ? "pair" : (armJs || tunedX64Entry) && engine === "v8" ? "pair-interleave" : "single"
            : "single";
        const groupSetting = process.env["AS_SIMD_UTF_SUPPLEMENTARY_GROUP"] ?? defaultGroup;
        const pairedUtf = packing !== undefined &&
            (groupSetting === "pair" || groupSetting === "pair-mixed" || groupSetting === "pair-interleave")
            ? groupSetting : undefined;
        const encodeMaskOverride = process.env["AS_SIMD_UTF_ENCODE_MASKS"];
        const lengthSetting = process.env["AS_SIMD_UTF_ENCODE_LENGTHS"];
        const encodeLengths = lengthSetting === "popcount" || lengthSetting === "packed" ? lengthSetting : undefined;
        const selectLaneMasks = process.env["AS_SIMD_SELECT_LANE_MASKS"] === "1";
        const tunedEncodeMasks = speedProfile && (armJs || armWago);
        const encodeMasks = encodeMaskOverride === "0" ? undefined : selectLaneMasks ? "expose" :
            encodeMaskOverride === "1" || tunedEncodeMasks ? "fused" : undefined;
        const tunedBmp = tunedEncodeMasks && encodeMaskOverride !== "0" && engine === "v8";
        const bmpOverride = process.env["AS_SIMD_UTF_ENCODE_BMP"];
        const bmpStoresOverride = process.env["AS_SIMD_UTF_BMP_STORES"];
        const coldBmp = tunedEncodeMasks && armJs && encodeMaskOverride !== "0" &&
            bmpOverride === undefined && bmpStoresOverride === undefined;
        const bmpDefault = coldBmp ? engine === "v8" ? "quad" : "pair" :
            tunedBmp ? "1" : tunedEncodeMasks && encodeMaskOverride !== "0" && armWago ? "pair" : "0";
        const bmpSetting = bmpOverride ?? bmpDefault;
        const publicWagoBmp = tunedEncodeMasks && armWago && encodeMaskOverride !== "0" &&
            bmpOverride === undefined && bmpStoresOverride === undefined;
        const bmpStores = bmpStoresOverride ?? (coldBmp ? engine === "v8" ? "cold-tile" : "cold-overlap" :
            publicWagoBmp ? "public-tail-isolated" : undefined);
        const bmpEncode = bmpSetting === "pair" || bmpSetting === "quad" ? bmpSetting :
            bmpSetting === "1" ? "single" : undefined;
        const decodeDispatchSetting = process.env["AS_SIMD_UTF_DECODE_DISPATCH"];
        const decodeDispatch = decodeDispatchSetting === "plan" || decodeDispatchSetting === "loads" || decodeDispatchSetting === "pack" ||
            decodeDispatchSetting === "table-compact" || decodeDispatchSetting === "table-shared" ||
            decodeDispatchSetting === "ascii-pairs" || decodeDispatchSetting === "ascii-runs" || decodeDispatchSetting === "ascii-fused"
            ? decodeDispatchSetting : undefined;
        const probePreset = speedProfile && arm64 && (engine === "jsc" || engine === "wago") ? "lazy" : undefined;
        const probeSetting = process.env["AS_SIMD_UTF_ENCODE_PROBES"] ?? probePreset;
        const encodeProbes = probeSetting === "lazy" || probeSetting === "reuse" ? probeSetting : undefined;
        const shortEncodeSetting = process.env["AS_SIMD_UTF_ENCODE_TWO_BYTES"];
        const tunePublicTwoByte = speedProfile && arm64 && (engine === "v8" || engine === "wago") &&
            process.env["AS_SIMD_UTF_TWO_BYTE_DISPATCH"] === undefined &&
            process.env["AS_SIMD_UTF_TWO_BYTE_WIDTH"] === undefined && process.env["AS_SIMD_UTF_DEFER_PADDING"] === undefined;
        const shortEncode = shortEncodeSetting === "entry" || shortEncodeSetting === "resume" ||
            shortEncodeSetting === "fields" || shortEncodeSetting === "compact" || shortEncodeSetting === "prefix" ||
            shortEncodeSetting === "prefix-mixed"
            ? shortEncodeSetting : shortEncodeSetting === undefined && tunePublicTwoByte
            ? engine === "wago" ? "public" : "public-mixed" : undefined;
        if (canSpecialize && (supplementary !== "off" || fixedWidth || continuationSchedule || encodeSupplementary || bmpEncode || encodeMasks || decodeDispatch || encodeProbes || shortEncode || encodeLengths)) {
            let utfOwnerPath;
            if (scheduleSupplementaryUtf(parser, supplementary, fixedWidth, packing, continuationSchedule, encodeSupplementary, pairedUtf, bmpEncode, encodeMasks, bmpEncode === "single" || tunedBmp, decodeDispatch, encodeProbes, shortEncode, bmpStores, encodeLengths, path => { utfOwnerPath = path; })) {
                if (supplementary === "sampled" || supplementary === "sampled-cold") {
                    this.outlinedHelpers.push(`${utfOwnerPath}/__asSimdUtfAsciiHeading`);
                }
                if (supplementary === "sampled-cold")
                    this.outlinedHelpers.push(`${utfOwnerPath}/__asSimdUtfDecodeOrdinary`);
                if (process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                    console.error("[as-simd] scheduled UTF transcoding runs");
            }
        }
        const blakeTarget = simdTarget();
        const batchDefault = engine === "v8" || engine === "wago"
            ? blakeTarget === "x64" ? "partial" :
                blakeTarget === "arm64" ? (engine === "v8" ? "partial-three-four" : "partial-four") : "0"
            : "0";
        const blakeBatch = process.env["AS_SIMD_BLAKE_BATCH"] ?? batchDefault;
        const armJscPairs = speedProfile && blakeTarget === "arm64" && engine === "jsc";
        const blakePair = (process.env["AS_SIMD_BLAKE_PAIR"] ?? (armJscPairs ? "1" : "0")) === "1";
        const blakePairHash = (process.env["AS_SIMD_BLAKE_PAIR_HASH"] ?? (armJscPairs && blakePair ? "1" : "0")) === "1";
        const pairSetting = process.env["AS_SIMD_BLAKE_PAIR_TAIL"] ?? (armJscPairs && blakePair ? "suffix" : undefined);
        const pairTail = pairSetting === "prefix" || pairSetting === "suffix" ? pairSetting : undefined;
        const blakeParents = process.env["AS_SIMD_BLAKE_PARENTS"];
        const parents = blakeParents === "pair" || blakeParents === "columns" ? blakeParents : undefined;
        const remainderPreset = speedProfile && blakeTarget === "arm64" && engine === "wago" &&
            process.env["AS_SIMD_BLAKE_BATCH"] === undefined ? "two-scalar" : undefined;
        const blakeRemainder = process.env["AS_SIMD_BLAKE_REMAINDER"] ?? remainderPreset;
        const remainder = blakeRemainder === "scalar" || blakeRemainder === "mixed" ||
            blakeRemainder === "full-mixed" || blakeRemainder === "two-scalar" ? blakeRemainder : undefined;
        if (canSpecialize && (blakeBatch === "1" || blakeBatch === "tree" || blakeBatch === "partial" ||
            blakeBatch === "partial-four" || blakeBatch === "partial-four-short" ||
            blakeBatch === "partial-three" || blakeBatch === "partial-three-four" || blakeBatch === "three" ||
            (blakeBatch === "0" && (blakePairHash || pairTail || remainder)))) {
            if (scheduleBlakeWholeBatch(parser, blakeBatch === "1" ? "exact" : blakeBatch, blakePairHash, pairTail, parents, remainder) &&
                process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error("[as-simd] scheduled a BLAKE3 chunk batch");
        }
        const x64Jsc = simdTarget() === "x64" && engine === "jsc";
        if (canSpecialize && blakePair &&
            scheduleBlakePairedColumns(parser) && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] packed two BLAKE3 chunks into independent column pairs");
        }
        const blakeColumns = process.env["AS_SIMD_BLAKE_COLUMNS"] ?? (x64Jsc ? "1" : "0");
        if (canSpecialize && (blakeColumns === "1" || blakeColumns === "block")) {
            if (scheduleBlakeColumns(parser, blakeColumns === "1") && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error("[as-simd] scheduled four independent add/xor/rotate chains");
        }
        const fixedDefault = !speedProfile || engine !== "v8" ? "0" :
            armJs ? "entry-call" : simdTarget() === "x64" ? "latin-entry" : "0";
        const fixedValidator = process.env["AS_SIMD_UTF8_FIXED_VALIDATE"] ?? fixedDefault;
        const fixedValidators = canSpecialize &&
            ["1", "latin", "latin-entry", "entry", "entry-call"].includes(fixedValidator)
            ? [...matchedValidators(parser)] : [];
        const dirtyBlocks = process.env["AS_SIMD_UTF8_DIRTY_BLOCKS"] ??
            (tunedX64Validator() ? "merged" : "0");
        if (canSpecialize && dirtyBlocks === "merged") {
            const merged = mergeChunkCarries(parser);
            if (merged && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error(`[as-simd] merged ${merged} SIMD chunk carry dispatches`);
        }
        if (canSpecialize && (dirtyBlocks === "shared-nibbles" || dirtyBlocks === "shared-lookup")) {
            const shared = shareNibbleWindows(parser, dirtyBlocks === "shared-lookup");
            if (shared && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error(`[as-simd] shared high nibbles across ${shared} SIMD chunk carry dispatches`);
        }
        if (specializeUtfValidatorTiles(parser, fixedValidators, fixedValidator) &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error("[as-simd] added fixed-width UTF-8 validation groups");
        const injectV128 = process.env["AS_SIMD_V128_FALLBACK"] !== "0" &&
            !this.program.options.hasFeature(16);
        const jsonWordTarget = simdTarget();
        const packedJsonWords = jsonWordTarget === "arm64" && (engine === "v8" || engine === "wago");
        const jsonWordStructural = jsonStructuralSetting ?? (speedProfile ? packedJsonWords ? "words-packed" : "words" : "0");
        const stringWordsSetting = process.env["AS_SIMD_JSON_STRING_WORDS"];
        const jsonStringWords = stringWordsSetting ??
            (speedProfile && (jsonWordTarget === undefined || jsonWordTarget === "arm64") ? "escape-tiered" : "0");
        const copyBulk = process.env["AS_SIMD_WORD_COPY_BULK"];
        const cleanCopySchedule = bulkMemory && speedProfile && process.env["AS_SIMD_BULK_MEMORY"] !== "0" ?
            copyBulk === "1" ? "full" : copyBulk === "tiled" ? "tiled" : undefined : undefined;
        if (injectV128 && privateMemory) {
            if (isJsonStringWordSchedule(jsonStringWords)) {
                if (lowerJsonStringWords(parser, jsonStringWords, cleanCopySchedule) && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                    console.error("[as-simd] lowered JSON string copies to packed words");
            }
            else if (stringWordsSetting === undefined && bulkMemory && speedProfile &&
                process.env["AS_SIMD_BULK_MEMORY"] !== "0" && copyBulk !== "0" &&
                (cleanCopySchedule || (jsonWordTarget === "x64" && (engine === "v8" || engine === "jsc")))) {
                if (scheduleBoundedCopies(parser, cleanCopySchedule ?? "tiled") && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                    console.error("[as-simd] grouped guarded copies into bounded spans");
            }
        }
        if (injectV128 && privateMemory && (jsonWordStructural === "words" || jsonWordStructural === "words-packed") &&
            scheduleJsonStructural(parser, jsonWordStructural).length &&
            process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error("[as-simd] lowered JSON structural scanning to allocation-free words");
        }
        const validatorWords = process.env["AS_SIMD_UTF8_SWAR_VALIDATION"];
        if (injectV128 && privateMemory && validatorWords !== "0") {
            const target = simdTarget();
            const tunedPrefix = speedProfile && (target === "arm64" || target === "x64") &&
                (engine === "v8" || engine === "wago" || (target === "arm64" && engine === "jsc"));
            const foldPrefix = (process.env["AS_SIMD_UTF8_PREFIX_PAIR"] ?? (tunedPrefix ? "1" : "0")) === "1";
            const tuneDirty = speedProfile && foldPrefix;
            const schedule = utfWordSchedule(validatorWords, target, engine, tuneDirty);
            const fallback = schedule === "two-byte-entry" ? utfWordSchedule(undefined, target, engine, tuneDirty) : undefined;
            const lowered = lowerUtfValidatorWords(parser, schedule, foldPrefix, fallback);
            if (lowered && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error(`[as-simd] lowered ${lowered} UTF-8 validators to packed words`);
        }
        const scalarTarget = simdTarget();
        const scalarBlakeProfile = scalarTarget === "x64" ||
            (scalarTarget === "arm64" && (engine === "v8" || engine === "wago"));
        const scalarBatch = process.env["AS_SIMD_BLAKE_SCALAR_BATCH"] ??
            (scalarBlakeProfile ? (engine === "wago" ? "calls" : "local") :
                speedProfile && (scalarTarget === undefined || scalarTarget === "arm64") ? "calls" : "0");
        if (injectV128 && privateMemory && (scalarBatch === "calls" || scalarBatch === "local")) {
            if (scheduleBlakeScalarBatches(parser, scalarBatch) && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error("[as-simd] scheduled scalar BLAKE3 chunk compression");
        }
        const wordMapFusion = process.env["AS_SIMD_WORD_MAP_FUSION"] ??
            (simdTarget() === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago") ||
                speedProfile && simdTarget() === "x64" && (engine === "v8" || engine === "wago") ? "1" : "0");
        const tunedWordEngine = speedProfile && (engine === "v8" || engine === "jsc" || engine === "wago");
        const tunedWordBulk = tunedWordEngine && scalarTarget === "arm64";
        const stereoStores = process.env["AS_SIMD_WORD_STEREO_STORES"] ??
            (tunedWordBulk ? "1" : tunedWordEngine && scalarTarget === "x64" ? "16" : "0");
        const tunedWordPopcount = injectV128 && privateMemory && tunedWordEngine &&
            (scalarTarget === "arm64" || scalarTarget === "x64");
        const countWordMaps = injectV128 && privateMemory && speedProfile &&
            (process.env["AS_SIMD_WORD_MAP_BIT_COUNTS"] ?? (tunedWordBulk ? "1" : "0")) === "1";
        const scratchSetting = wordScratchMode(speedProfile);
        const privateMapCountScratch = tunedWordBulk && scratchSetting === undefined;
        const reverseWordBulk = (process.env["AS_SIMD_REVERSE_WORD_BULK"] ?? (tunedWordBulk ? "1" : "0")) === "1";
        const patternWordFill = (process.env["AS_SIMD_PATTERN_WORD_FILL"] ?? (tunedWordBulk ? "1" : "0")) === "1";
        const forwardWordBulk = process.env["AS_SIMD_FORWARD_WORD_BULK"] === "1";
        const scalarMemory = injectV128 && process.env["AS_SIMD_OPTIMIZE"] !== "0" && !options.isWasm64 && !options.sharedMemory &&
            !options.hasFeature(2048) && !options.hasFeature(32) && !options.hasFeature(32768);
        const scalarBulk = scalarMemory && process.env["AS_SIMD_BULK_MEMORY"] !== "0" && options.hasFeature(8);
        const equalWordInputs = process.env["AS_SIMD_WORD_EQUAL_INPUTS"];
        const indexedChecksum = scalarMemory && indexedCopySchedule(speedProfile) !== undefined &&
            weightedBytesEnabled() && targetScheduleEnabled(process.env["AS_SIMD_COPY_CHECKSUM"], true);
        const floatMemory = process.env["AS_SIMD_WORD_FLOAT_MEMORY"];
        const floatMemorySchedule = floatMemory === "store" || floatMemory === "direct" ? floatMemory :
            floatMemory === undefined && speedProfile && (armJs || armWago) ? "profile" : undefined;
        const nativeIndex = process.env["AS_SIMD_NATIVE_INDEXED_STREAMS"];
        const wagoSaturation = engine === "wago" && process.env["AS_SIMD_NATIVE_INDEXED_SATURATION"] !== "0";
        const x64Indexed = scalarTarget === "x64" && (engine === undefined || engine === "v8" || engine === "jsc");
        const measuredNativeIndex = wagoSaturation && scalarTarget === "x64" ? "x64-wago" :
            x64Indexed ? "x64-pointwise" :
                wagoSaturation && arm64 ? "arm64-wago" :
                    arm64 && (engine === "v8" || engine === "jsc" || engine === "wago") ? engine : undefined;
        const nativeIndexProfile = canSpecialize && speedProfile
            ? nativeIndex === "1" ? "all" : nativeIndex === "saturation" ? "saturation" :
                nativeIndex === undefined ? measuredNativeIndex : undefined
            : undefined;
        const wordPrefix = process.env["AS_SIMD_WORD_PREFIX_CARRY"];
        const fallback = injectPortableVectors(parser, injectV128, this.baseDir, this.program.options.hasFeature(16) &&
            !this.program.options.hasFeature(32), injectV128 && wordMapFusion === "1" &&
            !options.isWasm64 && !options.sharedMemory && !options.hasFeature(2048) &&
            !options.hasFeature(32) && !options.hasFeature(32768), { reverse: scalarBulk && reverseWordBulk, patterns: scalarBulk && patternWordFill,
            forward: scalarBulk && forwardWordBulk, checksum: indexedChecksum,
            equalInputs: scalarBulk && (equalWordInputs === undefined ? tunedWordBulk : equalWordInputs === "1") }, injectV128 && privateMemory && speedProfile && armJs && engine === "jsc" &&
            scratchSetting === undefined, countWordMaps && (privateMapCountScratch ? "private" : true), tunedWordPopcount, injectV128 && privateMemory && speedProfile &&
            (stereoStores === "1" ? "all" : stereoStores === "16" && "halfwords"), scalarMemory ? floatMemorySchedule : undefined, nativeIndexProfile, scalarMemory && speedProfile ? (wordPrefix === "shift" || wordPrefix === "multiply" || wordPrefix === "independent"
            ? wordPrefix : wordPrefix === undefined && tunedWordBulk ? "profile" : undefined) : undefined, scalarMemory);
        this.fallbackSources = fallback.rewritten;
        this.sampledWordEquality = fallback.sampledEquality;
        if (simdTarget() === "arm64") {
            if (engine === "wago" && fallback.fusedWordMaps)
                this.wordScratchPreset = "float";
            if (engine === "v8" && fallback.automaticWordStores)
                this.wordScratchPreset = "1";
        }
        if (fallback.privateWordScratch)
            this.wordScratchPreset = "private";
        if (privateMemory && fallback.packedStoreScratch)
            this.wordScratchPreset ??= "private";
        const fp4Table = process.env["AS_SIMD_FP4_TABLE"] ??
            (speedProfile && arm64 && (engine === "v8" || engine === "jsc" || engine === "wago") ? "sign-fold" : undefined);
        const x64Compact = simdTarget() === "x64" && (engine === "v8" || engine === "jsc" || engine === "wago");
        const tunedDecodePairs = speedProfile && (armJs || armWago || x64Compact)
            ? (engine === "v8" || x64Compact ? "signed-padded" : "signed") : undefined;
        const decodePairs = process.env["AS_SIMD_COMPACT_DECODE_PAIRS"] ??
            tunedDecodePairs;
        if (speedProfile && privateMemory && !canSpecialize && decodePairs) {
            const formats = decodePairs.split(",");
            const signed = decodePairs === "signed" || decodePairs === "signed-padded" ? decodePairs : undefined;
            if (signed !== undefined || decodePairs === "all" || formats.includes("fp4"))
                specializeNibbleDecodePairs(parser);
            const widths = [6, 8].filter(width => signed !== undefined || decodePairs === "all" || formats.includes(`fp${width}`));
            if (widths.length)
                specializeFloatDecodePairs(parser, new Set(widths), signed);
        }
        const compactInteger = process.env["AS_SIMD_COMPACT_INTEGER_DECODE"] ?? (x64Compact ? "1" : "0");
        if (speedProfile && canSpecialize && compactInteger === "1" &&
            parser.sources.some(source => source.internalPath === "assembly/float/buffers" ||
                source.internalPath === "~lib/as-simd/assembly/float/buffers")) {
            (options.globalAliases ??= new Map()).set("AS_SIMD_COMPACT_INTEGER_DECODE", "1");
        }
        const floatGrid = process.env["AS_SIMD_MINIFLOAT_GRID"];
        const tunedFloatGrid = armJs || armWago || (simdTarget() === "x64" && (engine === "v8" || engine === "wago"));
        if (speedProfile && canSpecialize &&
            !options.globalAliases?.has("AS_SIMD_MINIFLOAT_GRID") &&
            parser.sources.some(source => source.internalPath === "assembly/float/vector" ||
                source.internalPath === "~lib/as-simd/assembly/float/vector")) {
            const explicitGrid = { shift: "1", mul: "2", "cap-bits": "3", "cap-mul": "4" };
            if (floatGrid === "shift" || floatGrid === "mul" || floatGrid === "cap-bits" || floatGrid === "cap-mul") {
                (options.globalAliases ??= new Map()).set("AS_SIMD_MINIFLOAT_GRID", explicitGrid[floatGrid]);
            }
            else if (floatGrid === undefined && simdTarget() === "x64" &&
                process.env["AS_SIMD_CAPPED_BUFFER_GRID"] !== "0" &&
                (engine === "v8" || engine === "jsc" || engine === "wago") &&
                !options.globalAliases?.has("AS_SIMD_COMPACT_BUFFER_GRID") &&
                !options.globalAliases?.has("AS_SIMD_CAPPED_BUFFER_GRID")) {
                (options.globalAliases ??= new Map()).set("AS_SIMD_CAPPED_BUFFER_GRID", engine === "v8" ? "1" : engine === "jsc" ? "2" : "3");
            }
            else if (floatGrid === undefined && tunedFloatGrid && !options.globalAliases?.has("AS_SIMD_COMPACT_BUFFER_GRID")) {
                (options.globalAliases ??= new Map()).set("AS_SIMD_COMPACT_BUFFER_GRID", armWago ? "1" : "2");
            }
        }
        if (privateMemory && !canSpecialize &&
            (fp4Table === "compact" || fp4Table === "direct" || fp4Table === "radix" || fp4Table === "sign-fold")) {
            const owner = fp4Source(parser);
            if (owner)
                specializeFp4PairTable(parser, owner, fp4Table);
        }
        if (speedProfile && canSpecialize && arm64 && (engine === "jsc" || engine === "wago") &&
            process.env["AS_SIMD_FP4_BATCH"] !== "0" && fp4Source(parser)) {
            (options.globalAliases ??= new Map()).set("AS_SIMD_FP4_BATCH", "1");
        }
        const bf16Prequiet = process.env["AS_SIMD_BF16_PREQUIET"] ??
            (speedProfile && (armJs || armWago) ? "1" : "0");
        if (canSpecialize && bf16Prequiet === "1" &&
            !options.globalAliases?.has("AS_SIMD_BF16_PREQUIET") &&
            parser.sources.some(source => source.internalPath === "assembly/float/buffers" ||
                source.internalPath === "~lib/as-simd/assembly/float/buffers")) {
            (options.globalAliases ??= new Map()).set("AS_SIMD_BF16_PREQUIET", "1");
        }
        const mxFP4Scale = process.env["AS_SIMD_MX_FP4_SCALE"] ??
            (speedProfile && canSpecialize && (armJs || armWago) ? (engine === "jsc" ? "3" : "1") : undefined);
        if ((mxFP4Scale === "1" || mxFP4Scale === "2" || mxFP4Scale === "3") &&
            !options.globalAliases?.has("AS_SIMD_MX_FP4_SCALE") && fp4Source(parser)) {
            (options.globalAliases ??= new Map()).set("AS_SIMD_MX_FP4_SCALE", mxFP4Scale);
        }
        const mxFP4GroupSetting = process.env["AS_SIMD_MX_FP4_GROUP"];
        const mxFP4Pipeline = process.env["AS_SIMD_MX_FP4_PIPELINE"] ??
            (speedProfile && arm64 && engine === "v8" && canSpecialize && mxFP4GroupSetting === undefined &&
                !options.hasFeature(4096) ? "2" : undefined);
        const packedMXFP4 = mxFP4Pipeline === "1" || mxFP4Pipeline === "2" || mxFP4Pipeline === "3";
        const mxFP4Group = mxFP4GroupSetting ??
            (packedMXFP4 || (speedProfile && arm64 && (engine === "v8" || (armWago && canSpecialize))) ? "4" : undefined);
        if (privateMemory && (mxFP4Group === "2" || mxFP4Group === "4") &&
            !options.globalAliases?.has("AS_SIMD_MX_FP4_GROUP") && fp4Source(parser)) {
            (options.globalAliases ??= new Map()).set("AS_SIMD_MX_FP4_GROUP", mxFP4Group);
        }
        if (privateMemory && packedMXFP4 && !options.globalAliases?.has("AS_SIMD_MX_FP4_PIPELINE") && fp4Source(parser)) {
            (options.globalAliases ??= new Map()).set("AS_SIMD_MX_FP4_PIPELINE", mxFP4Pipeline);
        }
        const floatBuffers = parser.sources.some(source => source.internalPath === "assembly/float/buffers" ||
            source.internalPath === "~lib/as-simd/assembly/float/buffers");
        if (canSpecialize && floatBuffers) {
            const bf16Encode = process.env["AS_SIMD_BF16_ENCODE"] ?? (speedProfile && armJs ? "3" : undefined);
            if (bf16Encode !== undefined && /^[0-4]$/.test(bf16Encode) && !options.globalAliases?.has("AS_SIMD_BF16_ENCODE"))
                (options.globalAliases ??= new Map()).set("AS_SIMD_BF16_ENCODE", bf16Encode);
            const tunedX64Float = speedProfile && simdTarget() === "x64" &&
                (engine === "v8" || engine === "jsc" || engine === "wago");
            const halfE5M2 = process.env["AS_SIMD_HALF_E5M2_WORDS"] ??
                (tunedX64Float ? "3" : undefined);
            if (halfE5M2 !== undefined && /^[023]$/.test(halfE5M2) && !options.globalAliases?.has("AS_SIMD_HALF_E5M2_WORDS"))
                (options.globalAliases ??= new Map()).set("AS_SIMD_HALF_E5M2_WORDS", halfE5M2);
            const nanMask = process.env["AS_SIMD_FLOAT_NAN_MASK"] ?? (tunedX64Float ? "2" : undefined);
            if ((nanMask === "1" || nanMask === "2") && !options.globalAliases?.has("AS_SIMD_FLOAT_NAN_MASK"))
                (options.globalAliases ??= new Map()).set("AS_SIMD_FLOAT_NAN_MASK", nanMask);
            const bf16Round = process.env["AS_SIMD_BF16_ROUND_MASK"] ?? (tunedX64Float && engine === "wago" ? "1" : undefined);
            if (bf16Round === "1" && !options.globalAliases?.has("AS_SIMD_BF16_ROUND_MASK"))
                (options.globalAliases ??= new Map()).set("AS_SIMD_BF16_ROUND_MASK", "1");
        }
        const quartets = privateMemory && speedProfile ? fuseHexQuartets(parser, !(canSpecialize && x64Jsc)) : 0;
        if (quartets && process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
            console.error(`[as-simd] fused adjacent hexadecimal lookups (${quartets})`);
    }
    afterInitialize(program) {
        if (this.fallbackSources && process.env["AS_SIMD_V128_FALLBACK"] !== "0" && !program.options.hasFeature(16))
            initializeVectorDefaults(program, this.baseDir, this.fieldAccessors);
    }
    afterCompile(module) {
        if (process.env["AS_SIMD_OPTIMIZE"] === "0")
            return;
        if (this.isolatedJsonSources.length) {
            isolateSourceFunctions(module, this.isolatedJsonSources, () => this.optimizeModule(module));
        }
        else
            this.optimizeModule(module);
    }
    optimizeModule(module) {
        preserveUtfLeadingHelper(module);
        preserveFunctions(module, this.outlinedHelpers);
        const equalRuns = process.env["AS_SIMD_WORD_EQUAL_RUNS"];
        if (this.fallbackSources && (equalRuns === "1" || equalRuns === undefined && simdTarget() === "x64")) {
            const scanners = [];
            for (let i = 0; i < module.getNumFunctions(); ++i) {
                const { name } = binaryen.getFunctionInfo(module.getFunctionByIndex(i));
                if (/\/__as_simd_words_*(?:MultiWordStream|(?:Indexed)?SatStream)\d+Scan$/.test(name))
                    scanners.push(name);
            }
            preserveFunctions(module, scanners);
        }
        if (this.fieldAccessors.reads.size && this.fieldAccessors.writes.size &&
            process.env["AS_SIMD_FIELD_COPIES"] !== "0" &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory)) &&
            module.hasMemory() && !module.getMemoryInfo().shared)
            new FieldCopies(module, this.fieldAccessors).run();
        const useWideIntrinsics = wideIntrinsicsEnabled() &&
            this.fallbackSources === 0 &&
            !!(module.getFeatures() & binaryen.Features.SIMD128);
        if (!useWideIntrinsics && (module.getFeatures() & binaryen.Features.SIMD128) &&
            process.env["AS_SIMD_ENGINE"] === "wago") {
            const probe = binaryen.readBinary(module.emitBinary());
            try {
                probe.setFeatures(module.getFeatures());
                preserveUtfLeadingHelper(probe);
                preserveFunctions(probe, this.outlinedHelpers);
                if (!this.optimizeExpressions(probe, false, false))
                    return;
            }
            finally {
                probe.dispose();
            }
        }
        this.optimizeExpressions(module, useWideIntrinsics, process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1");
    }
    optimizeExpressions(module, useWideIntrinsics, debug) {
        const options = this.program?.options;
        const speedBuild = options !== undefined &&
            options.optimizeLevelHint >= 3 && options.shrinkLevelHint === 0;
        const repeatedExits = process.env["AS_SIMD_JSON_SPACE_EXIT"];
        const scanExits = (repeatedExits === "mask" || repeatedExits === "word")
            ? scheduleRepeatedScanExits(module, repeatedExits) : 0;
        if (debug && scanExits)
            console.error(`[as-simd] reused failed loads in ${scanExits} repeated-value scans`);
        let wideKernels = 0;
        if (useWideIntrinsics) {
            wideKernels += insertJSONEscapeCopyIntrinsic(module);
        }
        const decimalFolds = foldDecimalDigits(module);
        if (debug && decimalFolds)
            console.error(`[as-simd] rewrote ${decimalFolds} decimal digit folds and calls`);
        const roundEngine = process.env["AS_SIMD_ENGINE"];
        const measuredRounds = simdTarget() === "arm64" &&
            (roundEngine === "v8" || roundEngine === "jsc" || roundEngine === "wago");
        const roundDefault = measuredRounds ? (roundEngine === "jsc" ? "transpose-tail" : "transpose2-tail") : "";
        const interleaveRounds = process.env["AS_SIMD_INTERLEAVE_ROUNDS"] ?? roundDefault;
        const sameWidth = /^([234])(?:x(2))?$/.exec(interleaveRounds);
        const transposeRounds = /^transpose(2)?(-tail)?$/.exec(interleaveRounds);
        let interleaved;
        if (speedBuild && (transposeRounds || sameWidth || interleaveRounds === "1") &&
            (module.getFeatures() & binaryen.Features.SIMD128)) {
            module.runPasses(["inlining", "remove-unused-brs", "merge-blocks", "vacuum"]);
            interleaved = interleaveRoundBlocks(module, interleaveRounds === "1", transposeRounds ? 4 : Number(sameWidth?.[1] ?? 2), Number(transposeRounds?.[1] ?? sameWidth?.[2] ?? 1), !!transposeRounds, !!transposeRounds?.[2]);
            module.runPasses(["simplify-locals", "vacuum"]);
        }
        else {
            module.runPasses(EXPOSE_PASSES);
        }
        const rangePrefix = process.env["AS_SIMD_JSON_NUMBER_PREFIX"];
        if (speedBuild && (rangePrefix === "word" || rangePrefix === "peel")) {
            const packed = packShortRangePrefixes(module, rangePrefix);
            if (packed && debug)
                console.error(`[as-simd] packed the short JSON number prefix at ${packed} bounded scans`);
        }
        const i64Product = i64ProductProfile(speedBuild);
        const factoring = integerProductFactoring(speedBuild);
        const weightedSums = weightedSumsEnabled(speedBuild);
        const exposeAllProducts = factoring === "all" || weightedSums ||
            speedBuild && process.env["AS_SIMD_FACTOR_INTEGER_PRODUCTS"] === "expose";
        if (module.getFeatures() & binaryen.Features.SIMD128) {
            if (i64Product || factoring || exposeAllProducts) {
                if (!i64Product || i64Product === "auto" || weightedSums)
                    exposeProductInputs(module, exposeAllProducts);
                else
                    module.runPasses(["precompute-propagate", "simplify-locals", "vacuum"]);
            }
            else if (speedBuild && mixedRuntimeShiftMode() && process.env["AS_SIMD_UNROLL"] !== "0" &&
                process.env["AS_SIMD_PORTABLE_MIXED"] !== "0" && process.env["AS_SIMD_MIXED_LANES"] !== "0") {
                exposeProductInputs(module, false, true);
            }
            if (!exposeAllProducts && firRollingWidth(speedBuild) && firRollingWeightMode() &&
                process.env["AS_SIMD_UNROLL"] !== "0")
                exposeFirWeights(module);
        }
        const recordCount = process.env["AS_SIMD_NATIVE_RECORD_COUNT"];
        if (speedBuild && (recordCount === "narrow8" || recordCount === "words8" || recordCount === "mixed8" ||
            recordCount === "trim8" || recordCount === "trim32" || recordCount === "packed-mixed8" ||
            sparseRecordSchedule(speedBuild)) &&
            (module.getFeatures() & binaryen.Features.SIMD128))
            exposeNativeRecordMasks(module);
        if (debug && interleaved?.size)
            console.error(`[as-simd] interleaved ${interleaved.size} SIMD block loops`);
        const popcountLoads = popcountLoadSchedule(speedBuild);
        if (popcountLoads &&
            process.env["AS_SIMD_LANE_POPCOUNT"] !== "0" && process.env["AS_SIMD_POPCOUNT_STORES"] !== "0" &&
            module.hasMemory() && !module.getMemoryInfo().shared &&
            (module.getFeatures() & binaryen.Features.SIMD128) &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory | binaryen.Features.SharedEverything)))
            exposeLanePopcountInputs(module);
        module.updateMaps();
        let copiesFused = 0;
        let samplesPacked = 0;
        const sampleSIMD = !!(module.getFeatures() & binaryen.Features.SIMD128);
        const armSampleSchedule = !sampleSIMD ? "words" : roundEngine === "wago" ? "all" : "all-gp";
        const packedSamples = process.env["AS_SIMD_PACKED_SAMPLES"] ?? (measuredRounds ? armSampleSchedule : "0");
        const sampleSchedule = sampleSIMD
            ? packedSamples === "1" || packedSamples === "even" || packedSamples === "all" || packedSamples === "all-gp"
            : packedSamples === "words";
        if (speedBuild && sampleSchedule && module.hasMemory() && !module.getMemoryInfo().shared &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory | binaryen.Features.SharedEverything))) {
            const packing = new PackedSamples(module, packedSamples);
            packing.run();
            samplesPacked = packing.rewrites;
            if (debug && samplesPacked)
                console.error(`[as-simd] packed ${samplesPacked} sample bit writers`);
        }
        const copySchedule = process.env["AS_SIMD_BULK_COPY_CHECKSUM"];
        const tunedBulkCopy = speedBuild && !sampleSIMD && simdTarget() === "arm64" &&
            (roundEngine === "v8" || roundEngine === "jsc");
        const bulkChecksum = copySchedule === "1" || copySchedule === "paired" ||
            (copySchedule === undefined && tunedBulkCopy);
        const indexedChecksum = sampleSIMD ? undefined : indexedCopySchedule(speedBuild);
        if (weightedBytesEnabled() && targetScheduleEnabled(process.env["AS_SIMD_COPY_CHECKSUM"], true) && module.hasMemory() &&
            !module.getMemoryInfo().shared && (sampleSIMD || bulkChecksum || indexedChecksum) &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory | binaryen.Features.SharedEverything))) {
            const copies = new CopyChecksums(module, bulkChecksum, indexedChecksum);
            copies.run();
            copiesFused = copies.rewrites;
            if (debug && copiesFused)
                console.error(`[as-simd] fused ${copiesFused} copies with checksums`);
        }
        if (speedBuild && (module.getFeatures() & binaryen.Features.SIMD128)) {
            const biasMode = process.env["AS_SIMD_CHANNEL_BIAS"] === "control" || process.env["AS_SIMD_CHANNEL_THRESHOLDS"] === "1"
                ? "all" : channelBiasMode();
            if (biasMode)
                exposeChannelBiasInputs(module, biasMode);
            const divisors = process.env["AS_SIMD_FLOAT_RECIPROCAL"] !== "0";
            const byteBlends = process.env["AS_SIMD_BYTE_FLOAT_BLEND"] === "expose" ||
                (byteFloatBlendEnabled() && floatBlendSchedule() !== undefined);
            if (divisors || byteBlends)
                exposeFloatInputs(module, divisors, byteBlends);
        }
        const nativeSimd = !!(module.getFeatures() & binaryen.Features.SIMD128);
        let mapsFused = 0;
        const baseByteDots = process.env["AS_SIMD_BASE_BYTE_DOTS"];
        if (speedBuild && nativeSimd && !(module.getFeatures() & binaryen.Features.RelaxedSIMD) && simdTarget() === "x64" &&
            baseByteDots !== "0" &&
            (roundEngine === "v8" || roundEngine === "jsc" || roundEngine === "wago")) {
            const dots = new BaseByteDots(module, roundEngine === "jsc", roundEngine === "wago" || baseByteDots === "1");
            dots.run();
            mapsFused += dots.rewrites;
            if (debug && dots.rewrites)
                console.error(`[as-simd] rescheduled ${dots.rewrites} standard SIMD byte dots`);
        }
        const vectors = new VectorOptimizer(module, speedBuild, popcountLoads, interleaved);
        let scalarFloatComparisons = 0;
        let laneIntervals = 0;
        let laneComparisons = 0;
        let widenedShuffles = 0;
        let nanMasks = 0;
        let modularLanes = 0;
        let nativeByteMaps = 0;
        const nativeMapMode = speedBuild && nativeSimd && process.env["AS_SIMD_NIBBLE_TABLES"] !== "0" &&
            module.hasMemory() && !module.getMemoryInfo().shared
            ? process.env["AS_SIMD_NATIVE_BYTE_MAP_STORES"] ?? (simdTarget() === "arm64" ? "late" : "1")
            : undefined;
        const lowerNativeMaps = (beforeUnrolling) => {
            const maps = new PackedByteStores(module, true, true);
            maps.run();
            nativeByteMaps = maps.rewrites;
            if (nativeByteMaps) {
                if (beforeUnrolling) {
                    for (const fn of maps.rewrittenFunctions)
                        module.runPassesOnFunction(fn, ["simplify-locals", "dce", "vacuum"]);
                }
                else
                    module.runPasses(["simplify-locals", "vacuum"]);
                if (debug)
                    console.error(`[as-simd] combined ${nativeByteMaps} vector byte maps`);
            }
        };
        let packedCursorFunctions;
        if (nativeSimd) {
            if (process.env["AS_SIMD_MAP_FUSION"] !== "0" && module.hasMemory() && !module.getMemoryInfo().shared &&
                !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory))) {
                const cursorSetting = process.env["AS_SIMD_CURSOR_MAP_FUSION"];
                const target = simdTarget();
                const tunedCursorMaps = cursorSetting === undefined && process.env["AS_SIMD_NIBBLE_TABLES"] !== "0" &&
                    (target === "x64" || target === "arm64") && (roundEngine === "v8" || roundEngine === "jsc" || roundEngine === "wago");
                const cursorMap = cursorSetting ?? (tunedCursorMaps ? "staged4" : "");
                const mixedCursor = /^gp([123])$/.exec(cursorMap);
                if (speedBuild && (/^(?:[124]|staged4)$/.test(cursorMap) || mixedCursor) &&
                    !(module.getFeatures() & (binaryen.Features.SharedEverything | binaryen.Features.CustomPageSizes))) {
                    const staged = cursorMap === "staged4" || mixedCursor !== null;
                    const maps = new CursorMapFusion(module, staged ? 4 : Number(cursorMap), staged, target === "arm64" && roundEngine === "wago", tunedCursorMaps, mixedCursor ? Number(mixedCursor[1]) : 0);
                    maps.run();
                    mapsFused += maps.rewrites;
                    if (debug && maps.rewrites)
                        console.error(`[as-simd] fused ${maps.rewrites} cursor map pairs`);
                }
                const maps = new VectorMapFusion(module, speedBuild);
                maps.run();
                mapsFused += maps.rewrites + maps.scanRewrites;
                if (debug && maps.scanRewrites)
                    console.error(`[as-simd] fused ${maps.scanRewrites} groups of text scans`);
            }
            if (nativeMapMode === "1") {
                lowerNativeMaps(true);
            }
            if (process.env["AS_SIMD_SHUFFLE_WIDEN"] !== "0") {
                const widener = new ShuffleWidener(module);
                widener.run();
                widenedShuffles = widener.rewrites;
            }
            const compareLanes = process.env["AS_SIMD_LANE_COMPARISONS"];
            if (speedBuild && (compareLanes === "1" ||
                (compareLanes === undefined && simdTarget() === "x64"))) {
                const compares = new LaneComparisons(module);
                compares.run();
                laneComparisons = compares.rewrites;
                if (debug && laneComparisons)
                    console.error(`[as-simd] simplified ${laneComparisons} unsigned lane comparisons`);
            }
            vectors.run();
            if (speedBuild && process.env["AS_SIMD_MODULAR_LANES"] !== "0") {
                const modular = new ModularLanes(module);
                modular.run();
                modularLanes = modular.rewrites;
            }
            const tunedNaNTests = simdTarget() === "x64" &&
                (roundEngine === "v8" || roundEngine === "jsc" || roundEngine === "wago") &&
                process.env["AS_SIMD_FLOAT_NAN_MASK"] === undefined;
            const nanTests = process.env["AS_SIMD_FLOAT_NAN_TESTS"] ?? (tunedNaNTests ? "3" : undefined);
            if (speedBuild && (nanTests === "1" || nanTests === "2" || nanTests === "3")) {
                const masks = new NaNMasks(module, nanTests);
                masks.run();
                nanMasks = masks.rewrites;
            }
            const upperLanes = process.env["AS_SIMD_UPPER_LANES"];
            if (speedBuild && (upperLanes === "1" || (upperLanes === undefined && simdTarget() === "arm64" &&
                (roundEngine === "v8" || roundEngine === "jsc")))) {
                const upper = new UpperLaneInterleaver(module);
                if (upperLanes === "1")
                    upper.run();
                else
                    for (const name of ["assembly/float/buffers/decodeFloats", "~lib/as-simd/assembly/float/buffers/decodeFloats"]) {
                        const fn = module.getFunction(name);
                        if (fn)
                            upper.runFunction(fn);
                    }
                widenedShuffles += upper.rewrites;
                if (debug && upper.rewrites)
                    console.error(`[as-simd] interleaved ${upper.rewrites} upper-lane widens`);
            }
            const strictDot = strictByteDotSchedule(module);
            if (strictDot) {
                const dots = new StrictByteDots(module, strictDot);
                dots.run();
                mapsFused += dots.rewrites;
                if (debug && dots.rewrites)
                    console.error(`[as-simd] lowered ${dots.rewrites} byte dots to standard SIMD`);
            }
        }
        else {
            const cursorSetting = process.env["AS_SIMD_WORD_CURSOR_MAP"];
            const target = simdTarget();
            const tunedCursorMap = cursorSetting === undefined && process.env["AS_SIMD_WORD_AFFINE"] !== "0";
            let cursorMap = cursorSetting ?? "";
            if (tunedCursorMap) {
                if (target === "arm64" && (roundEngine === "v8" || roundEngine === "jsc"))
                    cursorMap = "8";
                if (target === "arm64" && roundEngine === "wago")
                    cursorMap = "4";
                if (target === "x64" && roundEngine === "v8")
                    cursorMap = "8";
                if (target === "x64" && roundEngine === "wago")
                    cursorMap = "staged8";
            }
            if (speedBuild && /^(?:[1248]|staged4|staged8)$/.test(cursorMap) && module.hasMemory() && !module.getMemoryInfo().shared &&
                !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory |
                    binaryen.Features.SharedEverything | binaryen.Features.CustomPageSizes))) {
                const staged = cursorMap.startsWith("staged");
                const maps = new CursorMapFusion(module, Number(cursorMap.at(-1)), staged, roundEngine === "wago", tunedCursorMap, 0, 8);
                maps.run();
                mapsFused += maps.rewrites;
                if (tunedCursorMap)
                    packedCursorFunctions = maps.rewrittenFunctions;
                if (debug && maps.rewrites)
                    console.error(`[as-simd] fused ${maps.rewrites} packed cursor map pairs`);
            }
            rewriteScalarByteLoops(module, speedBuild);
            const squareRoots = process.env["AS_SIMD_SQRT_COMPARISONS"] === "1";
            const divisions = process.env["AS_SIMD_DIV_COMPARISONS"] === "1";
            const affine = process.env["AS_SIMD_AFFINE_COMPARISONS"] === "1";
            const ranges = process.env["AS_SIMD_FLOAT_RANGES"] === "1";
            const rounding = process.env["AS_SIMD_ROUND_COMPARISONS"] === "1";
            const integerConversions = process.env["AS_SIMD_INT_FLOAT_COMPARISONS"] === "1";
            const integerOperandPairs = speedBuild && process.env["AS_SIMD_INT_FLOAT_PAIRS"] === "1";
            if (squareRoots || divisions || affine || ranges || rounding || integerConversions || integerOperandPairs) {
                const gates = new FloatComparisons(module, { squareRoots, divisions, affine, ranges, rounding, integerConversions, integerOperandPairs });
                gates.run();
                scalarFloatComparisons = gates.rewrites;
            }
        }
        const allPackedByteMaps = speedBuild && process.env["AS_SIMD_WORD_AFFINE"] === "1";
        if (allPackedByteMaps || packedCursorFunctions?.size) {
            const maps = new PackedByteMaps(module);
            if (allPackedByteMaps)
                maps.run();
            else
                for (const func of packedCursorFunctions)
                    maps.runFunction(func);
            mapsFused += maps.rewrites;
            if (debug && maps.rewrites)
                console.error(`[as-simd] combined ${maps.rewrites} packed byte maps`);
        }
        const v8InlineCounts = speedBuild && simdTarget() === "arm64" &&
            process.env["AS_SIMD_ENGINE"] === "v8" && process.env["AS_SIMD_PACKED_LANE_COUNT"] !== "ctz";
        const inlineCounts = (process.env["AS_SIMD_INLINE_CTZ64"] ?? (v8InlineCounts ? "1" : "0")) === "1";
        const count32 = process.env["AS_SIMD_INLINE_CTZ32"];
        const inlineCounts32 = count32 === "1" ? "all" : count32 === "halfword" ? "halfword" : undefined;
        const stats = optimizeSwarExpressions(module, undefined, inlineCounts, inlineCounts32);
        module.runPasses(CLEANUP_PASSES);
        let wordScans = 0;
        const wordScanSchedule = wordScanSetting(speedBuild);
        if (wordScanSchedule && ["1", "batch", "pack", "batch-shared", "pack-shared", "adaptive"].includes(wordScanSchedule) &&
            !(module.getFeatures() & (binaryen.Features.SIMD128 | binaryen.Features.Memory64 | binaryen.Features.MultiMemory)) &&
            module.hasMemory() && !module.getMemoryInfo().shared) {
            const scans = new WordScanFusion(module, wordScanSchedule);
            scans.run();
            wordScans = scans.rewrites;
            if (wordScans)
                module.runPasses(CLEANUP_PASSES);
            if (debug && wordScans)
                console.error(`[as-simd] fused ${wordScans} packed-word scan groups`);
        }
        const loops = vectors.scheduleInlinedLoops();
        const qwordConstants = nativeSimd && speedBuild && qwordConstantSchedule();
        if (qwordConstants) {
            new QwordConstantProducts(module, qwordConstants).run();
        }
        if (!(module.getFeatures() & binaryen.Features.SIMD128) && process.env["AS_SIMD_SPARSE_COUNTS"] === "local") {
            const rewrites = optimizeSparseFunctions(module);
            if (debug)
                console.error(`[as-simd] rewrote ${rewrites} function-local sparse counts`);
        }
        if (!(module.getFeatures() & binaryen.Features.SIMD128) && process.env["AS_SIMD_SPARSE_COUNTS"] === "1") {
            module.optimize();
            const counts = new SparseCounts(module);
            counts.run();
            if (debug)
                console.error(`[as-simd] rewrote ${counts.replacements} sparse counts`);
        }
        if (useWideIntrinsics) {
            wideKernels += insertJSONEscapeCopyIntrinsic(module);
            for (let i = 0; i < 4; i++)
                module.optimize();
            module.updateMaps();
            wideKernels += insertWideIntrinsicKernels(module);
        }
        if (wideKernels) {
            module.optimize();
            module.updateMaps();
        }
        let transitions = 0;
        let signRewrites = 0;
        if (module.getFeatures() & binaryen.Features.SIMD128) {
            const textFunctions = tunedAsciiRuns()
                ? [...vectors.asciiFunctions].map(name => module.getFunction(name)).filter(Boolean)
                : [];
            const tuneText = textFunctions.length > 0;
            const carryMode = process.env["AS_SIMD_GUARDED_TRANSITIONS"];
            if (carryMode === "1" || (tuneText && carryMode === undefined)) {
                const guarded = new GuardedTransitions(module);
                if (carryMode === "1")
                    guarded.run();
                else
                    for (const fn of textFunctions)
                        guarded.runFunction(fn);
                transitions = guarded.rewrites;
            }
            const signMode = process.env["AS_SIMD_FAST_SIGN_TESTS"];
            if (signMode && ["1", "boolean", "predicate", "lazy", "lazy-if"].includes(signMode)) {
                const signs = new SignTests(module, signMode);
                signs.run();
                signRewrites = signs.rewrites;
            }
            else if (signMode === undefined) {
                const engine = process.env["AS_SIMD_ENGINE"];
                const armJs = simdTarget() === "arm64" && (engine === "v8" || engine === "jsc");
                if (speedBuild && armJs) {
                    const signs = new SignTests(module, "loop-exit");
                    signs.run();
                    signRewrites = signs.rewrites;
                }
                if (tuneText) {
                    const signs = new SignTests(module, "boolean");
                    for (const fn of textFunctions)
                        signs.runFunction(fn);
                    signRewrites += signs.rewrites;
                }
            }
            const fullMaskMode = process.env["AS_SIMD_FULL_MASKS"];
            const tuneFullMasks = fullMaskMode === undefined && speedBuild && simdTarget() === "arm64" &&
                process.env["AS_SIMD_ENGINE"] === "wago";
            if (fullMaskMode === "1" || tuneFullMasks) {
                const masks = new FullMaskTests(module, tuneFullMasks);
                masks.run();
                signRewrites += masks.rewrites;
            }
            const selectedMaskMode = process.env["AS_SIMD_SELECTED_MASK_TESTS"];
            const engine = process.env["AS_SIMD_ENGINE"];
            const target = simdTarget();
            const tuneMasks = selectedMaskMode === undefined && speedBuild &&
                (engine === "v8" || engine === "jsc" || engine === "wago");
            if (selectedMaskMode === "1" || tuneMasks && (target === "arm64" || target === "x64")) {
                const tunedX64 = tuneMasks && target === "x64";
                const laneWidths = tunedX64 ? 2 : tuneMasks && engine === "jsc" ? 1 | 2 | 4 : 1 | 2 | 4 | 8;
                const masks = new SelectedMaskTests(module, laneWidths, tunedX64);
                masks.run();
                signRewrites += masks.rewrites;
            }
        }
        if (nativeMapMode === "late")
            lowerNativeMaps(false);
        let constants = 0;
        if (process.env["AS_SIMD_LOOP_CONSTANTS"] !== "0" &&
            module.getFeatures() & binaryen.Features.SIMD128) {
            const wagoArm64 = simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago";
            constants = hoistLoopConstants(module, wagoArm64 ? 1024 : undefined);
            if (debug)
                console.error(`[as-simd] hoisted vector constants in ${constants} functions`);
        }
        if (debug) {
            console.error(`[as-simd] auto-injected vectors in ${this.fallbackSources} source(s); ` +
                `visited ${stats.expressions} expressions; fused ${stats.rewrites} SWAR patterns; optimized ${vectors.rewrites + widenedShuffles + nanMasks + modularLanes} vector expressions and loops; emitted ${wideKernels} wide custom-instruction call(s)`);
        }
        let scratch = 0;
        const localScratch = this.wordScratchPreset !== undefined && module.hasMemory() && !module.getMemoryInfo().shared &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory));
        const scratchMode = wordScratchMode(speedBuild) ??
            (localScratch ? this.wordScratchPreset : undefined) ??
            (this.fallbackSources && wordProfileEnabled("AS_SIMD_WORD_SCRATCH") ? "1" : undefined);
        if (!(module.getFeatures() & binaryen.Features.SIMD128) &&
            (scratchMode === "1" || scratchMode === "float" || scratchMode === "expose" || scratchMode === "private")) {
            const level = binaryen.getOptimizeLevel();
            const shrink = binaryen.getShrinkLevel();
            try {
                binaryen.setOptimizeLevel(this.program.options.optimizeLevelHint);
                binaryen.setShrinkLevel(this.program.options.shrinkLevelHint);
                module.optimize();
            }
            finally {
                binaryen.setOptimizeLevel(level);
                binaryen.setShrinkLevel(shrink);
            }
            if (scratchMode === "1" || scratchMode === "float") {
                scratch = localizeWordScratch(module, scratchMode === "float");
                if (scratch)
                    module.runPasses(["simplify-locals", "vacuum"]);
                if (debug)
                    console.error(`[as-simd] localized ${scratch} word scratch accesses`);
            }
            else if (scratchMode === "private") {
                scratch = privatizeWordScratch(module);
                if (scratch)
                    module.runPasses(["simplify-locals", "remove-unused-module-elements", "vacuum"]);
                if (debug)
                    console.error(`[as-simd] privatized ${scratch} word scratch accesses`);
            }
        }
        let packedCounts = 0;
        let wordRotations = 0;
        const packedStores = process.env["AS_SIMD_PACKED_BYTE_STORES"];
        if (speedBuild && scratch && packedStores !== "0" && process.env["AS_SIMD_WORD_AFFINE"] !== "0" &&
            (packedStores === "1" || localScratch && (simdTarget() === "arm64" || simdTarget() === "x64"))) {
            const maps = new PackedByteStores(module, process.env["AS_SIMD_PACKED_UPDATE_STORES"] === "1");
            maps.run();
            if (maps.rewrites)
                module.runPasses(["simplify-locals", "vacuum"]);
            if (debug && maps.rewrites)
                console.error(`[as-simd] combined ${maps.rewrites} packed byte stores`);
            const target = simdTarget();
            const paired = process.env["AS_SIMD_PAIRED_WORD_CURSOR"] ??
                (target === "arm64" && (roundEngine === "v8" || roundEngine === "jsc" || roundEngine === "wago") ? "4" :
                    target === "x64" && roundEngine === "v8" ? "4" :
                        target === "x64" && roundEngine === "jsc" ? "1" :
                            target === "x64" && roundEngine === "wago" ? "staged4" : "0");
            if (maps.rewrites && process.env["AS_SIMD_MAP_FUSION"] !== "0" && /^(?:[124]|staged4)$/.test(paired) &&
                module.hasMemory() && !module.getMemoryInfo().shared &&
                !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory |
                    binaryen.Features.SharedEverything | binaryen.Features.CustomPageSizes))) {
                const level = binaryen.getOptimizeLevel();
                const shrink = binaryen.getShrinkLevel();
                try {
                    binaryen.setOptimizeLevel(3);
                    binaryen.setShrinkLevel(0);
                    module.optimize();
                }
                finally {
                    binaryen.setOptimizeLevel(level);
                    binaryen.setShrinkLevel(shrink);
                }
                const staged = paired === "staged4";
                const pairs = new CursorMapFusion(module, staged ? 4 : Number(paired), staged, roundEngine === "wago", true, 0, 8, true);
                for (const func of maps.rewrittenFunctions)
                    pairs.runFunction(func);
                if (debug && pairs.rewrites)
                    console.error(`[as-simd] fused ${pairs.rewrites} paired-word cursor maps`);
            }
        }
        const rotateMode = process.env["AS_SIMD_SCALAR_ROTATES"];
        if (!(module.getFeatures() & binaryen.Features.SIMD128) &&
            (rotateMode === "1" || (rotateMode === undefined && speedBuild && scratch))) {
            const level = binaryen.getOptimizeLevel();
            const shrink = binaryen.getShrinkLevel();
            try {
                if (speedBuild && scratch) {
                    binaryen.setOptimizeLevel(3);
                    binaryen.setShrinkLevel(0);
                }
                wordRotations = foldScalarRotations(module, Boolean(speedBuild && scratch));
            }
            finally {
                binaryen.setOptimizeLevel(level);
                binaryen.setShrinkLevel(shrink);
            }
            if (debug && wordRotations)
                console.error(`[as-simd] fused ${wordRotations} full-word rotations`);
        }
        if (speedBuild && process.env["AS_SIMD_EARLY_BIT_COUNTS"] === "1" && module.hasMemory() &&
            !module.getMemoryInfo().shared &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory | binaryen.Features.SharedEverything))) {
            const schedule = new PackedPopcountSchedule(module);
            schedule.run();
            packedCounts = schedule.rewrites;
        }
        let byteReductions = 0;
        const byteReduction = process.env["AS_SIMD_WORD_BYTE_REDUCTION"];
        if (byteReduction === "multiply" && !(module.getFeatures() & binaryen.Features.SIMD128)) {
            const reduction = new WordByteReduction(module);
            reduction.run();
            byteReductions = reduction.rewrites;
            if (debug && byteReductions)
                console.error(`[as-simd] reduced ${byteReductions} packed byte counts with multiplication`);
        }
        const byteBatch = byteBatchSchedule(speedBuild);
        if (byteBatch !== undefined && module.hasMemory() &&
            !module.getMemoryInfo().shared &&
            !(module.getFeatures() & (binaryen.Features.SIMD128 | binaryen.Features.Memory64 | binaryen.Features.MultiMemory))) {
            const reduction = new BatchByteCounts(module, byteBatch);
            reduction.run();
            byteReductions = reduction.rewrites;
            if (debug && byteReductions)
                console.error(`[as-simd] batched ${byteReductions} packed byte count loops`);
        }
        let recordBatches = 0;
        const tuneRecordBatches = simdTarget() === "arm64" &&
            (roundEngine === "v8" || roundEngine === "jsc" || roundEngine === "wago");
        const recordWidth = Number(process.env["AS_SIMD_WORD_EQUALITY_BATCH"] ?? (tuneRecordBatches ? 8 : 0));
        if (speedBuild && process.env["AS_SIMD_UNROLL"] !== "0" && [2, 4, 8, 16].includes(recordWidth) &&
            module.hasMemory() && !module.getMemoryInfo().shared &&
            !(module.getFeatures() & (binaryen.Features.SIMD128 | binaryen.Features.Memory64 |
                binaryen.Features.MultiMemory | binaryen.Features.CustomPageSizes))) {
            if (this.sampledWordEquality)
                module.runPasses(["precompute-propagate", "remove-unused-brs", "merge-blocks", "simplify-locals", "vacuum"]);
            const maskedRecords = maskedRecordSchedule(speedBuild);
            const masked = maskedRecords === "factor" || maskedRecords === "unfactored" ? maskedRecords : undefined;
            const batches = new RecordEqualityBatches(module, recordWidth, masked);
            batches.run();
            recordBatches = batches.rewrites;
            if (debug && recordBatches)
                console.error(`[as-simd] batched ${recordBatches} whole-record comparison loops`);
        }
        const intervalMode = laneIntervalMode(nativeSimd && speedBuild);
        if (intervalMode) {
            const integerIntervalPairs = nativeSimd ? integerFloatComparisonsMode(speedBuild) :
                process.env["AS_SIMD_INT_FLOAT_COMPARISONS"] === "1";
            laneIntervals = fuseExposedIntervals(module, integerIntervalPairs, CLEANUP_PASSES, intervalMode !== "no-i32-scalar");
        }
        return laneComparisons + laneIntervals + scalarFloatComparisons + mapsFused + wordScans + copiesFused + samplesPacked + vectors.rewrites + widenedShuffles + nanMasks + modularLanes + stats.rewrites + loops + constants +
            byteReductions + recordBatches + nativeByteMaps +
            wideKernels + scratch + wordRotations + signRewrites + transitions + decimalFolds + packedCounts + scanExits +
            (interleaved?.size ?? 0) > 0;
    }
}
