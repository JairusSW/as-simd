import { fuseExtractMask } from "./extract-mask.js";
import { pairAlternatingRounds } from "./alternating-rounds.js";
import { foldWeightedBytes, weightedBytesEnabled } from "./weighted-sum.js";
import { preferredAdlerNarrowSchedule } from "./adler-groups.js";
import { crcFoldingEnabled, foldCrc16 } from "./crc16.js";
import { wholeVectorEquality } from "./vector-equality.js";
import { lowerWordRecurrences } from "./word-recurrence.js";
import { fuseInlineLaneMagnitude, fuseLaneMagnitude } from "./lane-magnitude.js";
import { packPrefix } from "./pack-prefix.js";
import { affineComparisonsEnabled, divisionComparisonsEnabled, extendedNarrowMasksEnabled, floatRangeMode, integerFloatComparisonsMode, integerOperandPairsEnabled, integerProductFactoring, laneEqualityMode, laneIntervalMode, nativeFloatPairMode, qwordConstantOrder, qwordConstantSchedule, roundComparisonsMode, sampledEqualityEnabled, simdTarget, sqrtComparisonsEnabled, targetScheduleEnabled, weightedSumsEnabled } from "./target.js";
import { commonBytePredicates } from "./loop-constants.js";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { scalarizeSignTest } from "./scalar-reduction.js";
import { fuseMaskedAverage, fusePackedArithmetic, fusePackedTags } from "./packed-arithmetic.js";
import { lowerNativeQ15 } from "./native-q15.js";
import { factorWeightedSum, fuseIntegerAffine, QwordConstantProducts } from "./native-integer-affine.js";
import { fuseFloatNarrow, fuseSignedFloatPack, lowerFloatClamp } from "./float-clamp.js";
import { FloatComparisons } from "./float-compare.js";
import { eliminateFloatRounding } from "./float-rounding.js";
import { lowerExactFloatInteger } from "./exact-float-integer.js";
import { fuseFractionalQ15 } from "./fractional-q15.js";
import { byteFloatBlendEnabled, floatBlendSchedule, fuseFloatBlend } from "./float-blend.js";
import { lowerExactVectorReciprocal } from "./float-reciprocal.js";
import { fuseMorphologyStages } from "./morphology-stages.js";
import { foldStencilMask } from "./stencil-mask.js";
import { isVectorLogic, synthesizeTernaryLogic } from "./ternary-logic.js";
import { accumulateRelaxedByteDots, boundedByteLocals, byteDotsEnabled, fuseByteDifferences, fuseConstantBytePairs, fuseHalfwordFields, fuseNarrowByteDots, splitByteDotLoop, widenRelaxedByteDots } from "./dot-product.js";
import { fuseNarrowMasks, fuseWrappingNarrow, packBoundedNarrow } from "./wrapping-narrow.js";
import { fuseSignedPairAverage, packShiftedNarrow } from "./shifted-narrow.js";
import { fuseSaturatingGain } from "./saturating-gain.js";
import { foldChannelThreshold, foldSaturatedThreshold } from "./saturated-threshold.js";
import { foldExtremaThreshold, foldSelectedLabelThreshold } from "./extrema-threshold.js";
import { channelBiasMode, foldChannelClippedBias, foldSaturatedBias } from "./saturated-bias.js";
import { fuseWidenedArithmetic } from "./widened-arithmetic.js";
import { shareByteThreshold } from "./threshold-reduction.js";
import { lanePopcount, storeLanePopcounts } from "./lane-popcount.js";
import { pairPackedStores } from "./word-packing.js";
import { composeByteRotations, rotateBytes, preferOneInputSwizzle, preferReverseSwizzle, selectOneInputSwizzle, selectReverseSwizzle, selectRotate8Shifts } from "./byte-rotate.js";
import { foldByteMap } from "./byte-map-chain.js";
import { shuffleByteSwap } from "./byte-swap.js";
import { narrowChannelShuffle, narrowQuadChannel } from "./channel-narrow.js";
import { widenChannelShuffle } from "./channel-interleave.js";
import { nibbleTableBlock, nibbleTableStore } from "./nibble-tables.js";
import { boundedSwizzle, composeSwizzles, foldNibblePopcount, lowerNibbleLookup } from "./bounded-swizzle.js";
import { ByteSetRewriter } from "./byte-set.js";
import { firstLaneSentinel, packedLaneSentinel, shareBranchMask, shareComputedMask, } from "./shared-mask.js";
import { narrowByteShift } from "./byte-shift.js";
import { fuseLaneFields } from "./lane-fields.js";
import { signedSignThreshold, signThreshold } from "./sign-threshold.js";
import { groupCompareScan } from "./compare-scan.js";
import { groupFirstMatch } from "./first-match.js";
import { asciiGroupingEnabled, groupAsciiRuns } from "./ascii-runs.js";
import { fuseMaskCounts, fuseNarrowThresholdCounts, fuseWideSignCounts, packSignMasks, wideSignSchedule } from "./mask-count.js";
import { foldWordSignLoop, signLoopSchedule } from "./word-sign-loop.js";
import { fuseSelectedMasks, SimdMaskRewriter } from "./simd.js";
import { armBitselect, fuseMaskedStore, maskedExtremum, VectorReductionRewriter } from "./vector-reduction.js";
import { VectorLoopUnroller } from "./unroll.js";
import { boxSumRow, boxSumWidth, groupedBoxSumsEnabled, isBoxSumArithmetic } from "./box-sums.js";
import { foldHighLaneMask, fuseVectorRange } from "./vector-range.js";
import { fuseLaneIntervals } from "./lane-intervals.js";
import { fuseLaneEquality } from "./lane-equality.js";
export class VectorOptimizer extends ExpressionRewriter {
    speedBuild;
    popcountLoads;
    interleaved;
    rewrites = 0;
    vectorRanges;
    laneIntervals;
    laneEquality;
    skipSmallLaneUnion;
    vectorHighMask;
    halfwordHighMask;
    unsignedRangeWidth;
    widenedArithmetic;
    widenedCoefficients;
    byteDifferences;
    selectedDifferences;
    constantBytePairs;
    boxAverage;
    boxWindows;
    laneFields;
    narrowChannels;
    widenChannels;
    quadChannels;
    cleanMagnitude;
    stencilMasks = process.env["AS_SIMD_STENCIL_MASKS"] ??
        (simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago" ? "arm64-wago" : undefined);
    stencilRoll;
    readOnlyAdlerGroups;
    horizontalLanePopcounts;
    packedSentinel;
    shiftedNarrow;
    stereoAverage;
    packedSentinelClz;
    compareScans;
    scanExtrema;
    armEventScans;
    bitmaskAlgebra;
    sampledEquality;
    integerAffine = targetScheduleEnabled(process.env["AS_SIMD_INTEGER_AFFINE"], true);
    factorProducts;
    earlyQwordConstants;
    weightedSums;
    floatComparisons;
    floatRanges;
    floatReciprocal = process.env["AS_SIMD_FLOAT_RECIPROCAL"] !== "0";
    morphologyStages;
    morphologyMemory;
    ternaryLogic;
    literalLogic;
    fourInputs;
    ternaryMemory;
    composedSwizzles;
    nativeQ15;
    dyadicFloat;
    fractionalQ15;
    q15Boost;
    floatBlend = floatBlendSchedule();
    byteFloatBlend = byteFloatBlendEnabled();
    selectCost;
    constructor(module, speedBuild = false, popcountLoads, interleaved) {
        super(module);
        this.speedBuild = speedBuild;
        this.popcountLoads = popcountLoads;
        this.interleaved = interleaved;
        this.extendedNarrowMasks = extendedNarrowMasksEnabled(speedBuild);
        if (this.extendedNarrowMasks)
            this.packedFloatComparisons = new FloatComparisons(module, {
                squareRoots: false, integerConversions: true, integerOperandPairs: true,
            });
        this.factorProducts = integerProductFactoring(speedBuild);
        const qwordOrder = speedBuild && qwordConstantOrder();
        const qwordConstants = speedBuild && qwordConstantSchedule();
        if (qwordConstants && (qwordOrder === "early-all" || qwordOrder === "early" && qwordConstants !== "narrow"))
            this.earlyQwordConstants = new QwordConstantProducts(module, qwordOrder === "early" ? "sparse" : qwordConstants);
        this.weightedSums = weightedSumsEnabled(speedBuild);
        const squareRoots = sqrtComparisonsEnabled(speedBuild);
        const divisions = divisionComparisonsEnabled(speedBuild);
        const affine = affineComparisonsEnabled(speedBuild);
        this.floatRanges = floatRangeMode(speedBuild);
        const rounding = roundComparisonsMode(speedBuild);
        const integerConversions = integerFloatComparisonsMode(speedBuild);
        const integerOperandPairs = integerOperandPairsEnabled(speedBuild);
        this.laneIntervals = laneIntervalMode(speedBuild);
        if (squareRoots || divisions || affine || rounding || integerConversions || integerOperandPairs || this.floatRanges)
            this.floatComparisons = new FloatComparisons(module, {
                squareRoots, divisions, affine, rounding, integerConversions, integerOperandPairs, ranges: this.floatRanges,
                integerIntervalPairs: this.laneIntervals ? integerConversions : false,
                vectorRootsOnly: process.env["AS_SIMD_SQRT_COMPARISONS"] !== "1",
                vectorDivisionsOnly: process.env["AS_SIMD_DIV_COMPARISONS"] !== "1",
                vectorAffineOnly: process.env["AS_SIMD_AFFINE_COMPARISONS"] !== "1",
                vectorRoundingOnly: process.env["AS_SIMD_ROUND_COMPARISONS"] !== "1",
            });
        const target = simdTarget();
        const engine = process.env["AS_SIMD_ENGINE"];
        const stencilRoll = process.env["AS_SIMD_STENCIL_ROLL"];
        const tunedStencilRoll = this.unroll && stencilRoll === undefined && process.env["AS_SIMD_STENCIL_MASKS"] === undefined &&
            (target === "arm64" || target === "x64") && (engine === "v8" || engine === "jsc" || engine === "wago");
        const stencilWidth = Number(stencilRoll);
        this.stencilRoll = tunedStencilRoll ? `${target}-${engine === "wago" ? "wago" : "js"}` :
            stencilRoll === "packed" || stencilRoll === "rows" || stencilRoll === "rows-chain" || stencilRoll === "rows-index" ? stencilRoll :
                stencilWidth === 1 || stencilWidth === 4 ? stencilWidth : undefined;
        const measuredPackedGain = (target === "arm64" || target === "x64") &&
            (engine === "v8" || engine === "jsc" || engine === "wago");
        const packedGain = process.env["AS_SIMD_FRACTIONAL_Q15"];
        this.fractionalQ15 = packedGain === undefined ? measuredPackedGain : packedGain === "1";
        const packedBoost = process.env["AS_SIMD_Q15_BOOST"];
        this.q15Boost = packedBoost === undefined ? measuredPackedGain : packedBoost === "1";
        const dyadic = process.env["AS_SIMD_DYADIC_FLOAT"];
        this.dyadicFloat = dyadic !== undefined ? dyadic === "1" :
            target === "x64" && (engine === "jsc" ? "unsigned-ceil" : engine === "v8" || engine === "wago");
        const floatPack = process.env["AS_SIMD_UNSIGNED_FLOAT_PACK"];
        if (floatPack === "bits" || floatPack === "relaxed") {
            this.floatPack = { kind: floatPack };
        }
        else if (floatPack === undefined && target === "x64") {
            if (engine === "wago")
                this.floatPack = { kind: "bits", nearestBytesOnly: true };
            if (engine === "v8")
                this.floatPack = { kind: "relaxed", nearestBytesOnly: true };
        }
        const signedFloatPack = process.env["AS_SIMD_SIGNED_FLOAT_PACK"];
        if (signedFloatPack === "bits" || signedFloatPack === "relaxed" || signedFloatPack === "int-clamp")
            this.signedFloatPack = { kind: signedFloatPack };
        else if (signedFloatPack === undefined && target === "x64" && engine === "wago")
            this.signedFloatPack = { kind: "int-clamp", bytesOnly: true };
        const q15 = process.env["AS_SIMD_Q15_NATIVE"];
        const measuredQ15 = target !== "x64" ? undefined :
            engine === "wago" ? "repair" : engine === "v8" || engine === "jsc" ? "prove" : undefined;
        this.nativeQ15 = q15 === undefined ? measuredQ15 : q15 === "1" ? "repair" : q15 === "prove" ? "prove" : undefined;
        const composedSwizzles = process.env["AS_SIMD_COMPOSED_SWIZZLES"];
        this.composedSwizzles = composedSwizzles === "1" || composedSwizzles === undefined &&
            speedBuild && target === "x64" && (engine === "v8" || engine === "wago");
        const tunedLogic = speedBuild && (target === "arm64" || target === "x64") && engine === "wago";
        const literalSetting = process.env["AS_SIMD_LOGIC_LITERAL_MASKS"];
        const logicSetting = process.env["AS_SIMD_TERNARY_LOGIC"];
        const tunedLiterals = speedBuild && target === "arm64" && (engine === "v8" || engine === "wago");
        const enableLiterals = logicSetting !== "0" && (literalSetting === undefined ? tunedLiterals : literalSetting === "1");
        this.ternaryLogic = (logicSetting ?? (tunedLogic || literalSetting === "1" ? "1" : "0")) === "1";
        this.literalLogic = !enableLiterals ? "disabled" : this.ternaryLogic ? "allow" : "only";
        this.fourInputs = (process.env["AS_SIMD_FOUR_INPUT_LOGIC"] ??
            (tunedLogic || enableLiterals ? "1" : "0")) === "1";
        this.selectCost = target === "arm64" ? 1 : 3;
        this.ternaryMemory = (this.ternaryLogic || enableLiterals) &&
            !(module.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything)) &&
            module.hasMemory() && !module.getMemoryInfo().shared;
        const tunedMorphology = speedBuild && (target === "x64" || target === "arm64") &&
            (engine === "v8" || engine === "jsc" || engine === "wago");
        this.morphologyStages = (process.env["AS_SIMD_MORPHOLOGY_STAGES"] ?? (tunedMorphology ? "1" : "0")) === "1";
        this.morphologyMemory = this.morphologyStages &&
            !(module.getFeatures() & (b.Features.MultiMemory | b.Features.SharedEverything)) &&
            module.hasMemory() && !module.getMemoryInfo().shared;
        this.laneEquality = laneEqualityMode(speedBuild);
        this.skipSmallLaneUnion = this.laneEquality === "halfwords" && target === "arm64" && engine === "wago";
        this.sampledEquality = sampledEqualityEnabled(speedBuild, true);
        const boxWindow = process.env["AS_SIMD_BOX_WINDOWS"];
        const tunedBoxWindow = boxWindow === undefined && (target === "arm64" || target === "x64") &&
            (engine === "v8" || engine === "wago") && process.env["AS_SIMD_UNROLL_FACTOR"] === undefined;
        const tunedBoxWidth = target === "x64" && engine === "v8" ? 2 : 4;
        const boxWindowWidth = Number(boxWindow ?? (tunedBoxWindow ? tunedBoxWidth : 0));
        if (speedBuild && (boxWindowWidth === 2 || boxWindowWidth === 4))
            this.boxWindows = new Map();
        const configuredMinimum = Number(process.env["AS_SIMD_BOX_WINDOWS_MIN_BLOCKS"]);
        const minimum = configuredMinimum === 64 || configuredMinimum === 4096
            ? configuredMinimum : tunedBoxWindow ? 4096 : 64;
        this.loops = new VectorLoopUnroller(module, speedBuild, this.boxWindows &&
            { inputs: this.boxWindows, width: boxWindowWidth, minimum });
        const tunedByteSets = speedBuild && (engine === "v8" || engine === "jsc" || engine === "wago");
        this.bytes = new ByteSetRewriter(module, speedBuild && target === "arm64" && (engine === "v8" || engine === "jsc"), tunedByteSets && target === "arm64" ? "full" : tunedByteSets && target === "x64" ? "ranges" : "off");
        const lateMaskCounts = process.env["AS_SIMD_LATE_MASK_COUNTS"];
        this.lateMaskCounts = lateMaskCounts === "1" || lateMaskCounts === undefined && speedBuild &&
            target === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago");
        const armCompareScans = engine === "wago" ? "end-index" : "simd";
        this.compareScans = process.env["AS_SIMD_COMPARE_SCANS"] ?? (speedBuild && target === "arm64" ? armCompareScans : undefined);
        const eventScans = process.env["AS_SIMD_ARM_EVENT_SCANS"];
        const extrema = process.env["AS_SIMD_SCAN_EXTREMA"];
        const extremaLayout = process.env["AS_SIMD_SCAN_EXTREMA_LAYOUT"];
        const defaultExtrema = speedBuild && engine === "wago" && (target === "arm64" || target === "x64");
        const selectExtrema = extrema === "auto" && speedBuild || extrema === undefined && defaultExtrema;
        const mask = extrema === "1" || extrema === "any" ? extrema :
            selectExtrema && target === "arm64" ? "any" : selectExtrema && target === "x64" ? "1" : undefined;
        if (mask)
            this.scanExtrema = {
                mask,
                guarded: extremaLayout === "guarded" || extremaLayout === undefined && defaultExtrema && selectExtrema,
                guardedOnly: extrema === undefined && extremaLayout === undefined,
            };
        if (speedBuild && target === "arm64")
            this.armEventScans = eventScans === "1" ? "group" : eventScans === "probe" ? "probe" : undefined;
        const ranges = process.env["AS_SIMD_VECTOR_RANGES"];
        const unsigned = process.env["AS_SIMD_UNSIGNED_RANGES"];
        const tunedUnsigned = target === "x64" || (target === "arm64" && engine === "wago");
        this.vectorRanges = (ranges ?? (target === "x64" && speedBuild ? "1" : "0")) === "1";
        this.unsignedRangeWidth = ranges === "0" ? 0 : unsigned === "1" ? 8 :
            unsigned === undefined && speedBuild && tunedUnsigned ? 16 : 0;
        const highMask = process.env["AS_SIMD_VECTOR_HIGH_MASK"];
        this.halfwordHighMask = highMask === undefined && speedBuild && target === "arm64" && engine === "jsc";
        this.vectorHighMask = this.halfwordHighMask || highMask === "compare" ? "compare" :
            highMask === "shift" ? "shift" : undefined;
        const tunedBoxAverage = speedBuild && (target === "arm64" || target === "x64") &&
            (engine === "v8" || engine === "jsc" || engine === "wago");
        this.boxAverage = (process.env["AS_SIMD_BOX_AVERAGE"] ?? (tunedBoxAverage ? "1" : "0")) === "1";
        this.wideSignCounts = wideSignSchedule(speedBuild && target === "arm64" ? engine : undefined);
        const signPacking = process.env["AS_SIMD_PACK_SIGN_MASKS"];
        const tunedSignMasks = speedBuild && (target === "arm64" || target === "x64") &&
            (engine === "v8" || engine === "jsc" || engine === "wago");
        const armSignShuffle = target === "arm64" && engine !== "wago";
        const x64Wago = target === "x64" && engine === "wago";
        if (speedBuild && (signPacking === "narrow" || signPacking === "shuffle" || signPacking === "mixed")) {
            this.packedSignMasks = signPacking;
            this.packedWordSignMasks = signPacking;
        }
        else if (tunedSignMasks && signPacking === undefined) {
            this.packedSignMasks = armSignShuffle ? "shuffle" : "narrow";
            this.packedWordSignMasks = x64Wago ? false : target !== "arm64" ? "narrow" : engine === "v8" ? "shuffle" : "mixed";
        }
        const signTests = process.env["AS_SIMD_SIGNED_SIGN_MASKS"];
        this.signedSignMasks = speedBuild && (signTests === "1" || (signTests === undefined && tunedSignMasks));
        this.signedWordSignMasks = signTests === "1" || !x64Wago;
        const thresholdCounts = process.env["AS_SIMD_NARROW_THRESHOLD_COUNTS"];
        this.narrowThresholdCounts = speedBuild && (thresholdCounts === "narrow" || thresholdCounts === "mixed")
            ? thresholdCounts : undefined;
        const tunedHorizontal = speedBuild && target === "arm64" &&
            process.env["AS_SIMD_LANE_POPCOUNT"] === undefined && process.env["AS_SIMD_POPCOUNT_LOADS"] === undefined;
        const horizontal = process.env["AS_SIMD_LANE_POPCOUNT_HORIZONTAL"] ??
            (tunedHorizontal && engine === "jsc" ? "shuffle" : tunedHorizontal && engine === "wago" ? "swizzle" : undefined);
        this.horizontalLanePopcounts = horizontal === "swizzle" || horizontal === "shuffle" ? horizontal : undefined;
        this.readOnlyAdlerGroups = speedBuild && (target === "arm64" && (engine === "v8" || engine === "jsc") ||
            Boolean(preferredAdlerNarrowSchedule(module)));
        const tunedMagnitude = speedBuild && target === "arm64" && (engine === "v8" || engine === "wago");
        this.cleanMagnitude = this.lateLoops &&
            (process.env["AS_SIMD_MAGNITUDE_CLEANUP"] ?? (tunedMagnitude ? "1" : "0")) === "1";
        const tunedArmArithmetic = speedBuild && target === "arm64" &&
            (engine === "v8" || engine === "jsc" || engine === "wago");
        this.bitmaskAlgebra = (process.env["AS_SIMD_BITMASK_ALGEBRA"] ??
            (tunedArmArithmetic && process.env["AS_SIMD_SELECT_LANE_MASKS"] !== "0" ? "1" : "0")) === "1";
        const armJavaScript = tunedArmArithmetic && (engine === "v8" || engine === "jsc");
        this.shiftedNarrow = (process.env["AS_SIMD_SHIFTED_NARROW"] ?? (armJavaScript ? "1" : "0")) === "1";
        this.stereoAverage = process.env["AS_SIMD_STEREO_AVERAGE"] ??
            (armJavaScript ? "packed" : tunedArmArithmetic ? "pairwise" : "");
        this.wordSignLoops = signLoopSchedule(tunedArmArithmetic);
        this.packedSentinel = (process.env["AS_SIMD_PACKED_LANE_SENTINEL"] ?? (tunedArmArithmetic ? "1" : "0")) === "1";
        this.packedSentinelClz = (process.env["AS_SIMD_PACKED_LANE_COUNT"] ??
            (tunedArmArithmetic && engine === "v8" ? "clz" : "ctz")) === "clz";
        const tunedX64Pairs = speedBuild && target === "x64" && (engine === "v8" || engine === "wago");
        this.widenedArithmetic = (process.env["AS_SIMD_WIDENED_ARITHMETIC"] ?? (tunedArmArithmetic ? "1" : "0")) === "1";
        this.widenedCoefficients = process.env["AS_SIMD_WIDENED_PRODUCTS_COEFFICIENTS"] === "1";
        this.laneFields = (process.env["AS_SIMD_LANE_FIELDS"] ?? (tunedArmArithmetic ? "1" : "0")) === "1";
        this.byteDifferences = (process.env["AS_SIMD_BYTE_DIFFERENCES"] ??
            (tunedArmArithmetic || (tunedX64Pairs && engine === "wago") ? "1" : "0")) === "1";
        this.selectedDifferences = (process.env["AS_SIMD_SELECTED_DIFFERENCES"] ??
            (speedBuild && target === "x64" && (tunedX64Pairs || engine === "jsc") ? "1" : "0")) === "1";
        this.constantBytePairs = (process.env["AS_SIMD_CONSTANT_BYTE_PAIRS"] ??
            (tunedArmArithmetic || tunedX64Pairs ? "1" : "0")) === "1";
        this.narrowChannels = (process.env["AS_SIMD_CHANNEL_NARROW"] ??
            (tunedX64Pairs || (tunedArmArithmetic && engine === "wago") ? "1" : "0")) === "1";
        this.quadChannels = (process.env["AS_SIMD_QUAD_CHANNELS"] ?? (tunedX64Pairs ? "1" : "0")) === "1";
        this.widenChannels = (process.env["AS_SIMD_CHANNEL_WIDEN"] ??
            (tunedArmArithmetic && engine === "wago" ? "1" : "0")) === "1";
    }
    extractMasks = process.env["AS_SIMD_EXTRACT_MASK"] === "1";
    packedTags = process.env["AS_SIMD_PACKED_TAGS"] === "1";
    floatClamps = (process.env["AS_SIMD_FLOAT_CLAMP"] ?? (simdTarget() === "x64" ? "1" : "0")) === "1";
    positiveDelta = process.env["AS_SIMD_POSITIVE_DELTA"] ??
        (simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago" ? "measured" : "0");
    floatRounding = process.env["AS_SIMD_FLOAT_ROUNDING"] !== "0";
    exactFloatInteger = process.env["AS_SIMD_EXACT_FLOAT_INTEGER"] !== "0";
    floatNarrow = process.env["AS_SIMD_FLOAT_NARROW"] !== "0";
    floatPack;
    signedFloatPack;
    popcountInputs = new Map();
    lanePopcounts = process.env["AS_SIMD_LANE_POPCOUNT"] === "1" ||
        (simdTarget() === "x64" && process.env["AS_SIMD_LANE_POPCOUNT"] !== "0");
    gpPacking = process.env["AS_SIMD_GP_PACKING"] !== "0";
    byteDots = byteDotsEnabled(this.module);
    lookupByteDots = process.env["AS_SIMD_BYTE_DOT"] === "1" ||
        (simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "v8");
    splitByteDots = this.byteDots && process.env["AS_SIMD_SPLIT_BYTE_DOTS"] === "1";
    halfwordFields = process.env["AS_SIMD_HALFWORD_FIELDS"] === "1";
    asciiFunctions = new Set();
    asciiRuns = asciiGroupingEnabled();
    lateLoops = process.env["AS_SIMD_LATE_LOOPS"] !== "0";
    packedLoads = new Set();
    inlineExits = new Set();
    conditionalCounts = new Set();
    lateMaskCounts;
    unscheduled = new Set();
    scheduled = new Set();
    deferredMagnitude = new Set();
    boxSumOps = boxSumWidth() ? new Map() : undefined;
    boxSumRows = this.boxSumOps && new Map();
    scheduleInlinedLoops() {
        if (!this.lateLoops || !this.unroll)
            return 0;
        let rewrites = 0;
        const retry = new InlinedLoopScheduler(this.module, this.speedBuild);
        let probe = "as-simd.inline-loop-probe";
        while (this.module.getFunction(probe))
            probe += ".";
        for (const func of this.unscheduled) {
            const boxOperations = this.boxSumOps?.get(func) ?? 0;
            const rowLoads = [...(this.boxSumRows?.get(func)?.values() ?? [])];
            const denseRows = rowLoads.filter(loads => loads >= 3).length;
            const boxSumCandidate = boxOperations >= 5 && denseRows >= 2 ||
                boxOperations >= 4 && rowLoads.length >= 3 && denseRows >= 1 &&
                    groupedBoxSumsEnabled();
            const lateCount = this.inlineExits.has(func) || this.conditionalCounts.has(func);
            const general = this.deferredMagnitude.has(func) || (this.packedLoads.has(func) && lateCount);
            if (this.scheduled.has(func) ||
                (!general && !boxSumCandidate))
                continue;
            const info = b.getFunctionInfo(func);
            const trial = this.module.addFunction(probe, info.params, info.results, info.vars, this.module.copyExpression(info.body));
            let matched;
            try {
                matched = retry.schedule(trial, !general);
            }
            finally {
                this.module.removeFunction(probe);
            }
            if (matched && retry.schedule(func, false))
                rewrites++;
        }
        return rewrites;
    }
    wholeEquality = process.env["AS_SIMD_WHOLE_EQUALITY"] === "1";
    reverseSwizzle = preferReverseSwizzle();
    oneInputSwizzle = preferOneInputSwizzle();
    rotate8Shifts = process.env["AS_SIMD_ROTATE8_SHIFTS"] === "1";
    rotateChains = process.env["AS_SIMD_ROTATE_CHAINS"] !== "0";
    swapHalfwords = simdTarget() !== "x64" || process.env["AS_SIMD_ENGINE"] === "jsc";
    byteRotates = process.env["AS_SIMD_ROTATE_BYTES"] === "1" ||
        (simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "jsc" &&
            process.env["AS_SIMD_ROTATE_BYTES"] !== "0");
    byteSwaps = process.env["AS_SIMD_BYTE_SWAPS"] !== "0";
    nibbleTables = process.env["AS_SIMD_NIBBLE_TABLES"] !== "0";
    x64 = simdTarget() === "x64";
    weightedBytes = weightedBytesEnabled();
    foldCrc = crcFoldingEnabled(true);
    unrollNibbleStores = this.x64 && process.env["AS_SIMD_ENGINE"] === "jsc";
    mergeMasks = commonBytePredicates() ||
        simdTarget() === "arm64" ||
        (simdTarget() === "x64" &&
            process.env["AS_SIMD_ENGINE"] === "jsc");
    selectedMasks = process.env["AS_SIMD_SELECT_LANE_MASKS"] === "1";
    alternatingRounds = process.env["AS_SIMD_ALTERNATING_ROUNDS"] === "1";
    tables = process.env["AS_SIMD_BYTE_SET"] !== "0";
    nativeNibbleLookup = process.env["AS_SIMD_NATIVE_NIBBLE_LOOKUP"];
    scalar = simdTarget() === "x64" ||
        process.env["AS_SIMD_GP_REDUCTIONS"] === "1";
    relaxSwizzles = !!(this.module.getFeatures() & b.Features.RelaxedSIMD) &&
        simdTarget() === "x64" &&
        process.env["AS_SIMD_BOUNDED_SWIZZLES"] !== "0";
    countMasks = simdTarget() === "x64" &&
        process.env["AS_SIMD_MASK_COUNTS"] !== "0";
    wideSignCounts;
    packedSignMasks;
    packedWordSignMasks;
    signedSignMasks;
    signedWordSignMasks;
    narrowThresholdCounts;
    wordSignLoops;
    wordSignFallbacks = new Set();
    laneMagnitude = process.env["AS_SIMD_LANE_MAGNITUDE"] !== "0";
    foldedMagnitude = new Set();
    wordRecurrences = process.env["AS_SIMD_WORD_RECURRENCES"] !== "0";
    armSelect = simdTarget() === "arm64" && process.env["AS_SIMD_ARM_BITSELECT"] !== "0";
    maskedExtrema = process.env["AS_SIMD_MASKED_EXTREMA"] !== "0";
    laneClamp = process.env["AS_SIMD_LANE_CLAMP"] !== "0";
    saturatingGain = process.env["AS_SIMD_SATURATING_GAIN"] !== "0";
    saturatedThreshold = process.env["AS_SIMD_SATURATED_THRESHOLD"] !== "0";
    extremaThreshold = process.env["AS_SIMD_EXTREMA_THRESHOLD"] !== "0";
    selectedLabelThreshold = process.env["AS_SIMD_SELECTED_LABEL_THRESHOLD"] !== "0";
    saturatedBias = process.env["AS_SIMD_SATURATED_BIAS"] !== "0";
    channelBias = channelBiasMode();
    wrappingNarrow = process.env["AS_SIMD_WRAPPING_NARROW"] !== "0";
    nativeFloatPairs = nativeFloatPairMode();
    narrowMasks = process.env["AS_SIMD_NARROW_MASKS"] !== "0";
    narrowMaskLocals = process.env["AS_SIMD_NARROW_MASK_LOCALS"] !== "0";
    extendedNarrowMasks;
    packedFloatComparisons;
    packNarrowMasks(expr) {
        const func = this.narrowMaskLocals ? this.currentFunction : undefined;
        return fuseNarrowMasks(this.module, expr, func, this.extendedNarrowMasks, this.packedFloatComparisons, this.nativeFloatPairs);
    }
    narrowPack = process.env["AS_SIMD_NARROW_PACK"];
    stereoLocalCoefficients = process.env["AS_SIMD_STEREO_LOCAL_COEFFICIENTS"] !== "0";
    sharedByteThreshold = process.env["AS_SIMD_SHARE_BYTE_THRESHOLD"] === "1";
    narrowShifts = (process.env["AS_SIMD_BYTE_LANE_SHIFTS"] ?? (simdTarget() === "arm64" ? "1" : "0")) === "1";
    thresholds = simdTarget() === "x64" &&
        process.env["AS_SIMD_SIGN_THRESHOLDS"] !== "0";
    composePermutations = process.env["AS_SIMD_PERMUTATIONS"] !== "0";
    packPrefixes = process.env["AS_SIMD_PACK_PREFIX"] !== "0";
    scan = process.env["AS_SIMD_GROUP_SCANS"] === "1" ||
        (simdTarget() === "x64" &&
            process.env["AS_SIMD_GROUP_SCANS"] !== "0");
    sharedMasks = process.env["AS_SIMD_SHARED_MASKS"] === "1" ||
        (simdTarget() === "x64" &&
            process.env["AS_SIMD_SHARED_MASKS"] !== "0");
    firstLane = this.firstLaneSchedule();
    firstLaneSchedule() {
        const mode = process.env["AS_SIMD_FIRST_LANE_WORDS"];
        return mode === "branch" || mode === "packed" ? mode : undefined;
    }
    sentinel = process.env["AS_SIMD_MASK_SENTINEL"] !== "0";
    unroll = process.env["AS_SIMD_UNROLL"] !== "0";
    bytes;
    masks = new SimdMaskRewriter(this.module);
    reduction = new VectorReductionRewriter(this.module);
    loops;
    boundedDotFunction = 0;
    boundedDotLocals = new Set();
    boundedDotLocal = (index) => {
        if (this.boundedDotFunction !== this.currentFunction) {
            this.boundedDotFunction = this.currentFunction;
            this.boundedDotLocals = boundedByteLocals(this.module, this.currentFunction);
        }
        return this.boundedDotLocals.has(index);
    };
    visit(expr) {
        if (this.speedBuild && this.stencilRoll &&
            expr && b.getExpressionId(expr) === b.LoopId) {
            const rolling = this.loops.rollStencil(expr, this.currentFunction, this.stencilRoll);
            if (rolling) {
                this.rewrites++;
                return this.module.block(null, [rolling, super.visit(expr)]);
            }
        }
        const maskSchedule = this.stencilMasks === "halfword-morphology" ? "bits" : this.stencilMasks;
        if (this.speedBuild && expr &&
            (maskSchedule === "bits" || maskSchedule === "packed" || maskSchedule === "mixed" || maskSchedule === "arm64-wago") &&
            b.getExpressionId(expr) === b.UnaryId) {
            const stencil = foldStencilMask(this.module, this.currentFunction, expr, maskSchedule, this.stencilMasks === "halfword-morphology");
            if (stencil !== expr) {
                this.rewrites++;
                return super.visit(stencil);
            }
        }
        if (this.narrowThresholdCounts && expr && b.getExpressionId(expr) === b.BinaryId && b.getExpressionType(expr) === b.i32) {
            const count = fuseNarrowThresholdCounts(this.module, this.currentFunction, expr, this.narrowThresholdCounts === "mixed");
            if (count !== expr) {
                this.rewrites++;
                return super.visit(count);
            }
        }
        if (this.packedSignMasks && expr && b.getExpressionId(expr) === b.BinaryId && b.getExpressionType(expr) === b.i32) {
            const packed = packSignMasks(this.module, this.currentFunction, expr, this.packedSignMasks, this.packedWordSignMasks);
            if (packed !== expr) {
                this.rewrites++;
                return super.visit(packed);
            }
        }
        if ((this.ternaryLogic || this.literalLogic !== "disabled") && expr && isVectorLogic(expr)) {
            const fused = synthesizeTernaryLogic(this.module, this.currentFunction, expr, this.ternaryMemory, this.selectCost, this.fourInputs, this.literalLogic);
            if (fused !== expr) {
                this.rewrites++;
                return super.visit(fused);
            }
        }
        if (this.weightedSums && expr && b.getExpressionId(expr) === b.BinaryId &&
            b.getExpressionType(expr) === b.v128) {
            const sum = factorWeightedSum(this.module, expr);
            if (sum !== expr) {
                this.rewrites++;
                return super.visit(sum);
            }
        }
        if (this.saturatedBias && expr && b.getExpressionId(expr) === b.BinaryId && b.getExpressionType(expr) === b.v128) {
            const threshold = this.saturatedThreshold ? foldSaturatedThreshold(this.module, expr) : expr;
            const channelThreshold = threshold === expr && this.speedBuild && process.env["AS_SIMD_CHANNEL_THRESHOLDS"] === "1"
                ? foldChannelThreshold(this.module, expr) : threshold;
            let folded = channelThreshold === expr ? foldSaturatedBias(this.module, expr) : channelThreshold;
            if (folded === expr && this.speedBuild && this.channelBias)
                folded = foldChannelClippedBias(this.module, expr, this.channelBias);
            if (folded !== expr) {
                this.rewrites++;
                return super.visit(folded);
            }
        }
        if (this.speedBuild && this.nativeNibbleLookup !== "0" && expr && b.getExpressionId(expr) === b.BinaryId) {
            const folded = foldNibblePopcount(this.module, expr);
            if (folded !== expr) {
                this.rewrites++;
                return super.visit(folded);
            }
        }
        if (this.wordSignLoops && expr && b.getExpressionId(expr) === b.LoopId && !this.wordSignFallbacks.has(expr)) {
            const fused = foldWordSignLoop(this.module, this.currentFunction, expr, this.wordSignLoops);
            if (fused) {
                if (this.wordSignLoops === "end")
                    this.wordSignFallbacks.add(expr);
                this.rewrites++;
                return super.visit(fused);
            }
        }
        if (this.widenedArithmetic && expr && b.getExpressionId(expr) === b.BinaryId) {
            const fused = fuseWidenedArithmetic(this.module, expr, this.widenedCoefficients);
            if (fused !== expr) {
                this.rewrites++;
                return super.visit(fused);
            }
        }
        if (this.packPrefixes && expr && b.getExpressionId(expr) === b.LoopId) {
            const prefix = packPrefix(this.module, this.currentFunction, expr, process.env["AS_SIMD_PACK_PLACEMENT"]);
            if (prefix) {
                this.rewrites++;
                return prefix === expr ? super.visit(expr) : this.module.block(null, [prefix, super.visit(expr)]);
            }
        }
        if (expr && this.nibbleTables && b.getExpressionId(expr) === b.BlockId) {
            const replacement = nibbleTableBlock(this.module, this.currentFunction, expr);
            if (replacement) {
                this.rewrites++;
                return super.visit(replacement);
            }
        }
        const packedGain = this.fractionalQ15 && this.speedBuild;
        const blend = this.speedBuild ? this.floatBlend : undefined;
        if ((packedGain || blend || this.floatNarrow) && expr && b.getExpressionId(expr) === b.BinaryId && b.getExpressionType(expr) === b.v128) {
            let narrowed = packedGain ? fuseFractionalQ15(this.module, this.currentFunction, expr, this.q15Boost) : expr;
            if (narrowed === expr && blend)
                narrowed = fuseFloatBlend(this.module, this.currentFunction, expr, blend, this.byteFloatBlend);
            if (narrowed === expr && this.floatNarrow && this.speedBuild && this.signedFloatPack)
                narrowed = fuseSignedFloatPack(this.module, this.currentFunction, expr, this.signedFloatPack);
            if (narrowed === expr && this.floatNarrow)
                narrowed = fuseFloatNarrow(this.module, expr, this.speedBuild ? this.floatPack : undefined);
            if (narrowed !== expr) {
                this.rewrites++;
                return super.visit(narrowed);
            }
        }
        if (this.speedBuild && this.narrowMasks && expr && b.getExpressionId(expr) === b.BinaryId) {
            const packed = this.packNarrowMasks(expr);
            if (packed !== expr) {
                this.rewrites++;
                return super.visit(packed);
            }
        }
        if (this.rotateChains && expr && b.getExpressionId(expr) === b.BinaryId) {
            const result = composeByteRotations(this.module, this.currentFunction, expr, this.swapHalfwords);
            if (result) {
                this.rewrites++;
                return super.visit(result);
            }
        }
        if (this.quadChannels && expr && b.getExpressionId(expr) === b.SIMDShuffleId) {
            const packed = narrowQuadChannel(this.module, expr);
            if (packed !== expr) {
                this.rewrites++;
                return super.visit(packed);
            }
        }
        if (this.speedBuild && this.composePermutations && expr && b.getExpressionType(expr) === b.v128) {
            const mapped = foldByteMap(this.module, expr);
            if (mapped !== expr) {
                this.rewrites++;
                return super.visit(mapped);
            }
        }
        if (this.composePermutations && expr && b.getExpressionId(expr) === b.BinaryId) {
            const composed = composeSwizzles(this.module, expr);
            if (composed) {
                this.rewrites++;
                return this.visit(composed);
            }
        }
        if (expr && this.laneEquality && b.getExpressionId(expr) === b.BinaryId) {
            const folded = fuseLaneEquality(this.module, expr, this.laneEquality === "halfwords", this.skipSmallLaneUnion);
            if (folded !== expr) {
                this.rewrites++;
                return super.visit(folded);
            }
        }
        if (expr && this.tables && b.getExpressionId(expr) === b.BinaryId) {
            const rewritten = this.bytes.rewrite(expr, this.currentFunction);
            if (rewritten !== expr) {
                this.rewrites++;
                return super.visit(rewritten);
            }
        }
        return super.visit(expr);
    }
    rewrite(expr) {
        let rewritten = expr;
        switch (b.getExpressionId(expr)) {
            case b.LoadId:
                if (this.lateLoops) {
                    const type = b.getExpressionType(expr);
                    if (type === b.i64 || type === b.v128)
                        this.packedLoads.add(this.currentFunction);
                    if (this.boxSumRows && type === b.v128) {
                        const row = boxSumRow(b.getExpressionInfo(expr));
                        if (row !== undefined) {
                            const func = this.currentFunction;
                            let rows = this.boxSumRows.get(func);
                            if (!rows) {
                                rows = new Map();
                                this.boxSumRows.set(func, rows);
                            }
                            rows.set(row, (rows.get(row) ?? 0) + 1);
                        }
                    }
                }
                break;
            case b.SIMDShuffleId:
                if (this.narrowChannels)
                    rewritten = narrowChannelShuffle(this.module, expr);
                if (rewritten === expr && this.widenChannels)
                    rewritten = widenChannelShuffle(this.module, expr);
                if (rewritten === expr && this.reverseSwizzle)
                    rewritten = selectReverseSwizzle(this.module, expr);
                if (rewritten === expr && this.rotate8Shifts)
                    rewritten = selectRotate8Shifts(this.module, expr, this.currentFunction);
                if (rewritten === expr && this.oneInputSwizzle)
                    rewritten = selectOneInputSwizzle(this.module, expr);
                break;
            case b.SIMDTernaryId: {
                const average = process.env["AS_SIMD_MASKED_AVERAGE"];
                if (this.speedBuild && (average === "1" ||
                    average === undefined && (simdTarget() === "arm64" || simdTarget() === "x64") &&
                        process.env["AS_SIMD_ENGINE"] === "wago"))
                    rewritten = fuseMaskedAverage(this.module, expr, average === "1");
                if (rewritten !== expr)
                    break;
                if (this.selectedDifferences)
                    rewritten = this.reduction.fuseAbsoluteDifference(expr);
                if (rewritten === expr && this.laneClamp)
                    rewritten = this.reduction.fuseExtremum(expr);
                break;
            }
            case b.StoreId: {
                if (this.lanePopcounts && process.env["AS_SIMD_POPCOUNT_STORES"] !== "0")
                    rewritten = storeLanePopcounts(this.module, this.currentFunction, expr, this.popcountInputs, this.popcountLoads);
                if (rewritten !== expr)
                    break;
                if (!this.nibbleTables)
                    break;
                const bytes = b.getExpressionInfo(expr).bytes;
                if ((bytes === 16 && !this.unrollNibbleStores) ||
                    (bytes === 8 && this.x64))
                    rewritten =
                        nibbleTableStore(this.module, this.currentFunction, expr) || expr;
                break;
            }
            case b.SelectId:
            case b.BreakId:
                if (this.lateLoops && b.getExpressionId(expr) === b.BreakId) {
                    const branch = b.getExpressionInfo(expr);
                    if (branch.value && branch.condition && b.getExpressionId(branch.condition) === b.BinaryId) {
                        const condition = b.getExpressionInfo(branch.condition);
                        if (condition.op === b.EqInt32 && b.getExpressionId(condition.right) === b.ConstId)
                            this.inlineExits.add(this.currentFunction);
                    }
                }
                if (this.sharedMasks &&
                    shareComputedMask(this.module, expr, this.currentFunction))
                    this.rewrites++;
                break;
            case b.IfId:
            case b.SelectId:
                if (this.laneIntervals) {
                    rewritten = fuseLaneIntervals(this.module, expr, this.laneIntervals !== "no-i32-scalar");
                    if (rewritten !== expr)
                        break;
                }
                if (this.floatRanges && this.floatComparisons) {
                    rewritten = this.floatComparisons.lower(expr, this.currentFunction);
                    if (rewritten !== expr)
                        break;
                }
                if (b.getExpressionId(expr) === b.SelectId)
                    break;
                if (this.packedSentinel)
                    rewritten = this.foldPackedSentinel(expr);
                if (rewritten === expr && this.shareMask(expr))
                    this.rewrites++;
                break;
            case b.BlockId:
                if (this.floatRanges && this.floatComparisons)
                    this.rewrites += this.floatComparisons.lowerRangeBlock(expr);
                if (this.sharedByteThreshold) {
                    const { children } = b.getExpressionInfo(expr);
                    for (let i = 1; i < children.length; i++)
                        if (shareByteThreshold(this.module, this.currentFunction, children[i - 1], children[i]))
                            this.rewrites++;
                }
                if (this.gpPacking)
                    this.rewrites += pairPackedStores(this.module, this.currentFunction, b.getExpressionInfo(expr).children);
                if (this.maskedExtrema && fuseMaskedStore(this.module, expr))
                    this.rewrites++;
                if (this.laneMagnitude && fuseLaneMagnitude(this.module, expr)) {
                    this.rewrites++;
                    if (this.cleanMagnitude)
                        this.foldedMagnitude.add(this.currentFunction);
                }
                if (this.byteSwaps && shuffleByteSwap(this.module, expr))
                    this.rewrites++;
                if (this.sharedMasks || this.firstLane) {
                    const { children } = b.getExpressionInfo(expr);
                    for (let i = 1; i < children.length; i++)
                        if (b.getExpressionId(children[i]) === b.IfId &&
                            this.shareMask(children[i], children[i - 1]))
                            this.rewrites++;
                }
                break;
            case b.UnaryId:
                if (this.lateLoops && this.lateMaskCounts) {
                    const count = b.getExpressionInfo(expr);
                    if (count.op === b.PopcntInt32 && b.getExpressionId(count.value) === b.UnaryId) {
                        const mask = b.getExpressionInfo(count.value);
                        if (mask.op === b.BitmaskVecI8x16) {
                            const vector = b.getExpressionInfo(mask.value);
                            const value = vector.id === b.LocalSetId
                                ? b.getExpressionInfo(vector.value) : vector;
                            if (value.id === b.IfId && b.getExpressionId(value.condition) === b.LocalGetId)
                                this.conditionalCounts.add(this.currentFunction);
                        }
                    }
                }
                rewritten = this.reduction.rewrite(expr);
                if (this.exactFloatInteger && this.speedBuild && rewritten === expr)
                    rewritten = lowerExactFloatInteger(this.module, expr, this.currentFunction, this.dyadicFloat);
                if (this.floatRounding && rewritten === expr)
                    rewritten = eliminateFloatRounding(this.module, expr);
                if (this.byteDots && rewritten === expr)
                    rewritten = widenRelaxedByteDots(this.module, expr, this.boundedDotLocal, this.lookupByteDots);
                if (this.signedSignMasks && rewritten === expr)
                    rewritten = signedSignThreshold(this.module, expr, this.signedWordSignMasks);
                if (this.thresholds && rewritten === expr)
                    rewritten = signThreshold(this.module, expr);
                break;
            case b.BinaryId:
                if (this.floatComparisons) {
                    rewritten = this.floatComparisons.lower(expr, this.currentFunction);
                    if (rewritten !== expr)
                        break;
                }
                if (this.boxSumOps && isBoxSumArithmetic(b.getExpressionInfo(expr).op)) {
                    const func = this.currentFunction;
                    this.boxSumOps.set(func, (this.boxSumOps.get(func) ?? 0) + 1);
                }
                if (this.morphologyStages && b.getExpressionType(expr) === b.v128) {
                    rewritten = fuseMorphologyStages(this.module, this.currentFunction, expr, this.morphologyMemory);
                    if (rewritten !== expr)
                        break;
                }
                if (this.floatReciprocal) {
                    rewritten = lowerExactVectorReciprocal(this.module, expr);
                    if (rewritten !== expr)
                        break;
                }
                if (this.extremaThreshold && b.getExpressionType(expr) === b.v128) {
                    rewritten = foldExtremaThreshold(this.module, expr);
                    if (rewritten !== expr)
                        break;
                }
                if (this.selectedLabelThreshold && b.getExpressionType(expr) === b.v128) {
                    rewritten = foldSelectedLabelThreshold(this.module, expr);
                    if (rewritten !== expr)
                        break;
                }
                if (this.saturatedThreshold) {
                    rewritten = foldSaturatedThreshold(this.module, expr);
                    if (rewritten !== expr)
                        break;
                }
                if (this.nativeNibbleLookup === "1" || this.nativeNibbleLookup === "all") {
                    rewritten = lowerNibbleLookup(this.module, this.currentFunction, expr, this.nativeNibbleLookup === "all");
                    if (rewritten !== expr)
                        break;
                }
                if (this.selectedMasks || this.bitmaskAlgebra)
                    rewritten = fuseSelectedMasks(this.module, expr, this.bitmaskAlgebra);
                if (rewritten !== expr)
                    break;
                if (this.laneMagnitude) {
                    rewritten = fuseInlineLaneMagnitude(this.module, expr);
                    if (rewritten !== expr && this.cleanMagnitude)
                        this.foldedMagnitude.add(this.currentFunction);
                }
                if (rewritten !== expr)
                    break;
                if (this.vectorHighMask)
                    rewritten = foldHighLaneMask(this.module, expr, this.vectorHighMask, this.halfwordHighMask);
                if (rewritten !== expr)
                    break;
                if (this.vectorRanges || this.unsignedRangeWidth)
                    rewritten = fuseVectorRange(this.module, expr, this.vectorRanges, this.unsignedRangeWidth);
                if (rewritten !== expr)
                    break;
                if (this.laneIntervals) {
                    rewritten = fuseLaneIntervals(this.module, expr, this.laneIntervals !== "no-i32-scalar");
                    if (rewritten !== expr)
                        break;
                }
                if (this.byteDifferences)
                    rewritten = fuseByteDifferences(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.constantBytePairs)
                    rewritten = fuseConstantBytePairs(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.byteDots) {
                    rewritten = fuseNarrowByteDots(this.module, expr, this.boundedDotLocal, this.lookupByteDots);
                    if (rewritten === expr)
                        rewritten = accumulateRelaxedByteDots(this.module, expr, this.boundedDotLocal, this.lookupByteDots);
                }
                if (rewritten !== expr)
                    break;
                if (this.halfwordFields)
                    rewritten = fuseHalfwordFields(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.narrowShifts)
                    rewritten = narrowByteShift(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.laneFields)
                    rewritten = fuseLaneFields(this.module, this.currentFunction, expr);
                if (rewritten !== expr)
                    break;
                if (this.extractMasks)
                    rewritten = fuseExtractMask(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.wholeEquality || this.sampledEquality)
                    rewritten = wholeVectorEquality(this.module, expr, this.sampledEquality, this.wholeEquality);
                if (rewritten !== expr)
                    break;
                if (this.lanePopcounts || this.horizontalLanePopcounts)
                    rewritten = lanePopcount(this.module, this.currentFunction, expr, this.popcountInputs, this.horizontalLanePopcounts);
                if (rewritten !== expr)
                    break;
                if (this.byteRotates)
                    rewritten = rotateBytes(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.maskedExtrema)
                    rewritten = maskedExtremum(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.speedBuild && (this.positiveDelta === "1" || this.positiveDelta === "measured"))
                    rewritten = this.reduction.fusePositiveDifference(expr, this.positiveDelta === "measured");
                if (rewritten !== expr)
                    break;
                if (this.armSelect)
                    rewritten = armBitselect(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.packedTags)
                    rewritten = fusePackedTags(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.floatClamps)
                    rewritten = lowerFloatClamp(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.saturatingGain)
                    rewritten = fuseSaturatingGain(this.module, this.currentFunction, expr);
                if (rewritten !== expr)
                    break;
                rewritten = fusePackedArithmetic(this.module, expr, this.boxAverage ? this.currentFunction : 0, this.speedBuild, this.boxWindows);
                if (this.nativeQ15 && this.speedBuild)
                    rewritten = lowerNativeQ15(this.module, this.currentFunction, rewritten, this.nativeQ15 === "repair");
                if (rewritten !== expr)
                    break;
                if (this.wrappingNarrow)
                    rewritten = fuseWrappingNarrow(this.module, expr, this.currentFunction);
                if (rewritten !== expr)
                    break;
                if (this.speedBuild && this.narrowMasks)
                    rewritten = this.packNarrowMasks(expr);
                if (rewritten !== expr)
                    break;
                if (this.speedBuild && (this.stereoAverage === "pairwise" || this.stereoAverage === "packed"))
                    rewritten = fuseSignedPairAverage(this.module, this.currentFunction, expr, this.stereoAverage === "packed", this.stereoLocalCoefficients);
                if (rewritten !== expr)
                    break;
                if (this.speedBuild && this.shiftedNarrow)
                    rewritten = packShiftedNarrow(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.narrowPack === "shuffle" || this.narrowPack === "swizzle")
                    rewritten = packBoundedNarrow(this.module, expr, this.narrowPack === "swizzle");
                if (rewritten !== expr)
                    break;
                if (this.relaxSwizzles)
                    rewritten = boundedSwizzle(this.module, expr, this.composedSwizzles);
                if (rewritten !== expr)
                    break;
                if (this.mergeMasks)
                    rewritten = this.masks.rewrite(expr);
                if (rewritten === expr && this.countMasks)
                    rewritten = fuseMaskCounts(this.module, expr, this.currentFunction);
                if (rewritten === expr && this.wideSignCounts)
                    rewritten = fuseWideSignCounts(this.module, expr, this.wideSignCounts);
                break;
            case b.LoopId:
                if (this.splitByteDots) {
                    rewritten = splitByteDotLoop(this.module, this.currentFunction, expr, this.boundedDotLocal);
                    if (rewritten !== expr)
                        break;
                }
                if (this.alternatingRounds || this.interleaved?.has(this.currentFunction))
                    rewritten = pairAlternatingRounds(this.module, expr);
                if (rewritten !== expr)
                    break;
                if (this.weightedBytes)
                    rewritten = foldWeightedBytes(this.module, this.currentFunction, expr, undefined, this.readOnlyAdlerGroups);
                if (rewritten !== expr)
                    break;
                if (this.foldCrc)
                    rewritten = foldCrc16(this.module, this.currentFunction, expr);
                if (rewritten !== expr)
                    break;
                if (this.wordRecurrences)
                    rewritten = lowerWordRecurrences(this.module, this.currentFunction, expr);
                if (rewritten !== expr)
                    break;
                if (this.compareScans === "simd" || this.compareScans === "mixed" ||
                    this.compareScans === "offset" || this.compareScans === "end-index")
                    rewritten = groupCompareScan(this.module, this.currentFunction, expr, this.compareScans);
                if (rewritten === expr) {
                    const groupScans = this.scan || this.armEventScans;
                    if (groupScans || this.scanExtrema && process.env["AS_SIMD_GROUP_SCANS"] !== "0")
                        rewritten = groupFirstMatch(this.module, expr, this.currentFunction, this.armEventScans, this.scanExtrema && { ...this.scanExtrema, only: !groupScans });
                }
                if (rewritten === expr && this.asciiRuns) {
                    rewritten = groupAsciiRuns(this.module, this.currentFunction, expr);
                    if (rewritten !== expr)
                        this.asciiFunctions.add(b.getFunctionInfo(this.currentFunction).name);
                }
                if (rewritten === expr && this.unroll) {
                    if (this.earlyQwordConstants) {
                        expr = this.earlyQwordConstants.runLoop(expr, this.currentFunction);
                        rewritten = expr;
                    }
                    if (this.foldedMagnitude.has(this.currentFunction) && !this.scheduled.has(this.currentFunction))
                        this.deferredMagnitude.add(this.currentFunction);
                    else
                        rewritten = this.loops.rewrite(expr, this.currentFunction);
                }
                if (this.lateLoops)
                    (rewritten === expr ? this.unscheduled : this.scheduled).add(this.currentFunction);
                break;
        }
        if (rewritten === expr &&
            this.packedSentinel &&
            (b.getExpressionId(expr) === b.SelectId || b.getExpressionId(expr) === b.BlockId))
            rewritten = this.foldPackedSentinel(expr);
        if (rewritten === expr &&
            this.sharedMasks &&
            this.sentinel &&
            (b.getExpressionId(expr) === b.SelectId ||
                b.getExpressionId(expr) === b.BlockId))
            rewritten = firstLaneSentinel(this.module, expr);
        if (rewritten === expr &&
            this.scalar &&
            (b.getExpressionId(expr) === b.UnaryId ||
                b.getExpressionId(expr) === b.BinaryId))
            rewritten = scalarizeSignTest(this.module, expr);
        if (rewritten === expr && this.integerAffine && this.speedBuild && b.getExpressionType(expr) === b.v128)
            rewritten = fuseIntegerAffine(this.module, expr, this.factorProducts);
        if (rewritten !== expr)
            this.rewrites++;
        return rewritten;
    }
    shareMask(expr, previous) {
        return Boolean(this.firstLane && shareBranchMask(this.module, expr, this.currentFunction, previous, this.firstLane)) ||
            (this.sharedMasks && shareBranchMask(this.module, expr, this.currentFunction, previous));
    }
    foldPackedSentinel(expr) {
        return packedLaneSentinel(this.module, expr, this.packedSentinelClz ? this.currentFunction : 0);
    }
}
class InlinedLoopScheduler extends ExpressionRewriter {
    matched = false;
    boxOnly = false;
    equality = process.env["AS_SIMD_SCHEDULE_EQUALITY"] !== "0";
    loops;
    constructor(module, speedBuild) {
        super(module);
        this.loops = new VectorLoopUnroller(module, speedBuild);
    }
    schedule(func, boxOnly) {
        this.module.runPassesOnFunction(func, [
            "ssa", "precompute-propagate", "simplify-locals", "dce",
            "remove-unused-brs", "merge-blocks", "vacuum",
        ]);
        this.module.optimizeFunction(func);
        this.matched = false;
        this.boxOnly = boxOnly;
        this.runFunction(func);
        return this.matched;
    }
    rewrite(expr) {
        if (!this.boxOnly && this.equality && b.getExpressionId(expr) === b.BinaryId)
            return wholeVectorEquality(this.module, expr);
        if (b.getExpressionId(expr) !== b.LoopId)
            return expr;
        const result = this.boxOnly ? this.loops.rewriteBoxSum(expr, this.currentFunction) : this.loops.rewrite(expr, this.currentFunction);
        this.matched ||= result !== expr;
        return result;
    }
}
