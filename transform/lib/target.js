export function simdTarget() {
    const target = process.env["AS_SIMD_TARGET"];
    return target === "native" ? process.arch : target;
}
export function portableProfile() {
    const target = simdTarget();
    return (target === undefined || target === "portable") && process.env["AS_SIMD_ENGINE"] === undefined;
}
export function engineNeutralProfile() {
    const target = simdTarget();
    return process.env["AS_SIMD_ENGINE"] === undefined &&
        (target === undefined || target === "portable" || target === "arm64" || target === "x64");
}
export function portableSaturationDefaults() {
    return portableProfile();
}
export function crossSignSaturationEnabled(native, unsignedClamp = false) {
    const setting = process.env[unsignedClamp ? "AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP" : "AS_SIMD_CROSS_SIGN_SATURATION"];
    if (setting !== undefined)
        return setting === "1";
    if (!native && portableSaturationDefaults())
        return true;
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    if (target !== "arm64" && target !== "x64")
        return false;
    return engine === "jsc" || engine === "wago" || (engine === "v8" && (!native || target === "x64"));
}
export function nativeCopyWidth(speedBuild) {
    if (!speedBuild)
        return;
    const setting = process.env["AS_SIMD_NATIVE_COPY"];
    if (setting !== undefined)
        return setting === "4" ? 4 : setting === "8" ? 8 : undefined;
    const engine = process.env["AS_SIMD_ENGINE"];
    return simdTarget() === "x64" && (engine === "v8" || engine === "jsc") ? 4 : undefined;
}
export function firDotProfile() {
    const setting = process.env["AS_SIMD_FIR_DOT"];
    if (setting !== undefined)
        return setting === "zip2" || setting === "zip4" || setting === "split2" || setting === "split4" ? setting : undefined;
    if (process.env["AS_SIMD_ROLLING_FIR"] !== undefined || simdTarget() !== "x64")
        return;
    const engine = process.env["AS_SIMD_ENGINE"];
    return engine === "v8" || engine === "jsc" || engine === "wago" ? engine : undefined;
}
function tunedFirWidth() {
    const target = simdTarget(), engine = process.env["AS_SIMD_ENGINE"];
    if (engine !== "v8" && engine !== "jsc" && engine !== "wago")
        return;
    if (target === "x64")
        return 2;
    if (target === "arm64")
        return engine === "jsc" ? 2 : 4;
    return;
}
export function weightedSumsEnabled(speedBuild) {
    if (!speedBuild)
        return false;
    const setting = process.env["AS_SIMD_FACTOR_WEIGHTED_SUMS"];
    return setting === undefined ? tunedFirWidth() !== undefined : setting === "1";
}
export function sqrtComparisonsEnabled(speedBuild) {
    const setting = process.env["AS_SIMD_SQRT_COMPARISONS"];
    return setting === undefined ? speedBuild && nativeFloatComparisons() : setting === "1";
}
export function divisionComparisonsEnabled(speedBuild) {
    const setting = process.env["AS_SIMD_DIV_COMPARISONS"];
    return setting === undefined ? speedBuild && nativeFloatComparisons() : setting === "1";
}
export function affineComparisonsEnabled(speedBuild) {
    const setting = process.env["AS_SIMD_AFFINE_COMPARISONS"];
    if (setting !== undefined)
        return setting === "1";
    return speedBuild && nativeFloatComparisons() &&
        !(simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "jsc");
}
export function floatRangeMode(speedBuild) {
    const setting = process.env["AS_SIMD_FLOAT_RANGES"];
    if (setting !== undefined)
        return setting === "1";
    return speedBuild && nativeFloatComparisons() ? "scalar" : false;
}
export function roundComparisonsMode(speedBuild) {
    const setting = process.env["AS_SIMD_ROUND_COMPARISONS"];
    if (setting !== undefined)
        return setting === "1";
    if (!speedBuild || !nativeFloatComparisons())
        return false;
    return simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "jsc" ? "directed" : true;
}
export function integerFloatComparisonsMode(speedBuild) {
    const setting = process.env["AS_SIMD_INT_FLOAT_COMPARISONS"];
    if (setting !== undefined)
        return setting === "1";
    if (!speedBuild || !nativeFloatComparisons())
        return false;
    const target = simdTarget(), engine = process.env["AS_SIMD_ENGINE"];
    if (target === "arm64" && engine === "jsc")
        return "scalar";
    if (target === "x64" && engine === "wago")
        return "no-signed-vector-f32";
    return true;
}
export function laneIntervalMode(nativeSpeedBuild) {
    const setting = process.env["AS_SIMD_LANE_INTERVALS"];
    if (setting !== undefined)
        return setting === "1";
    if (!nativeSpeedBuild || simdTarget() !== "x64")
        return false;
    const engine = process.env["AS_SIMD_ENGINE"];
    if (engine === "wago")
        return "no-i32-scalar";
    return engine === "jsc";
}
export function integerOperandPairsEnabled(speedBuild) {
    const setting = process.env["AS_SIMD_INT_FLOAT_PAIRS"];
    return speedBuild && (setting === undefined ? nativeFloatComparisons() : setting === "1");
}
export function extendedNarrowMasksEnabled(speedBuild) {
    const setting = process.env["AS_SIMD_EXTENDED_NARROW_MASKS"];
    return speedBuild && (setting === undefined ? nativeFloatComparisons() : setting === "1");
}
export function nativeFloatPairMode() {
    const setting = process.env["AS_SIMD_NATIVE_FLOAT_PAIRS"];
    if (setting !== undefined)
        return setting === "mixed" ? "mixed" : setting === "1";
    return simdTarget() === "x64" && nativeFloatComparisons() ? "mixed" : false;
}
function nativeFloatComparisons() {
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    return (target === "arm64" || target === "x64") && (engine === "v8" || engine === "jsc" || engine === "wago");
}
export function firRollingWidth(speedBuild) {
    if (!speedBuild)
        return;
    const setting = process.env["AS_SIMD_ROLLING_FIR"];
    if (setting !== undefined)
        return setting === "2" ? 2 : setting === "4" ? 4 : undefined;
    const tuned = tunedFirWidth();
    if (tuned)
        return tuned;
    const target = simdTarget();
    if (process.env["AS_SIMD_ENGINE"] === undefined &&
        (target === undefined || target === "portable" || target === "arm64" || target === "x64"))
        return 2;
    return;
}
export function integerProductFactoring(speedBuild) {
    if (!speedBuild)
        return;
    const setting = process.env["AS_SIMD_FACTOR_INTEGER_PRODUCTS"];
    if (setting !== undefined)
        return setting === "1" ? "all" : undefined;
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    return (target === "arm64" || target === "x64") && (engine === "v8" || engine === "jsc" || engine === "wago")
        ? "qword" : undefined;
}
export function i64ProductProfile(speedBuild) {
    if (!speedBuild)
        return undefined;
    const setting = process.env["AS_SIMD_I64_PRODUCT"];
    if (setting !== undefined)
        return setting === "gp" || setting === "mixed" || setting === "control" ? setting : undefined;
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    if (process.env["AS_SIMD_MIXED_LANES"] !== "0" && (target === "arm64" || target === "x64") &&
        (engine === "jsc" || engine === "v8"))
        return "auto";
    return undefined;
}
export function qwordConstantSchedule() {
    const setting = process.env["AS_SIMD_QWORD_CONSTANTS"];
    if (setting !== undefined)
        return setting === "sparse" || setting === "narrow" || setting === "auto" ? setting : undefined;
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    if (target !== "arm64" && target !== "x64")
        return;
    if (engine === "wago")
        return "sparse";
    if (engine === "v8")
        return target === "arm64" ? "sparse" : "auto";
    if (engine === "jsc")
        return target === "arm64" ? "auto" : "narrow";
    return undefined;
}
export function qwordConstantOrder() {
    const setting = process.env["AS_SIMD_QWORD_CONSTANTS_ORDER"];
    if (setting !== undefined)
        return setting === "early" || setting === "early-all" ? setting : undefined;
    const target = simdTarget();
    if (process.env["AS_SIMD_QWORD_CONSTANTS"] !== undefined || (target !== "arm64" && target !== "x64"))
        return;
    const engine = process.env["AS_SIMD_ENGINE"];
    return engine === "v8" ? "early" : engine === "jsc" ? "early-all" : undefined;
}
export function tunedI64ProductSchedule(loads, combinedInputs) {
    const engine = process.env["AS_SIMD_ENGINE"];
    const target = simdTarget();
    if (loads === 1)
        return engine === "jsc" ? "gp" : "mixed";
    if (loads === 2 && (engine === "jsc" && target === "x64" ||
        combinedInputs && engine === "v8" && target === "arm64" && integerProductFactoring(true)))
        return "mixed";
    return undefined;
}
export function targetScheduleEnabled(setting, portable) {
    if (setting === "0" || setting === "1")
        return setting === "1";
    const target = simdTarget();
    return target === "x64" || (portable && (target === undefined || target === "arm64"));
}
export function wordProfileEnabled(option) {
    return (process.env[option] ?? process.env["AS_SIMD_WORD_ARITHMETIC"]) === "1";
}
export function wordScratchMode(speedBuild) {
    const setting = process.env["AS_SIMD_WORD_SCRATCH"];
    if (setting !== undefined || !speedBuild || process.env["AS_SIMD_WORD_TERNARY_LOGIC"] !== "1")
        return setting;
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    if ((target === "arm64" || target === "x64") && (engine === "v8" || engine === "wago" ||
        (target === "x64" && engine === "jsc")))
        return "private";
    return undefined;
}
export function exactMapSchedule(target, engine) {
    if (target !== "arm64" && target !== "x64")
        return;
    if (engine === "jsc" || engine === "wago")
        return "staged";
    if (engine === "v8")
        return target === "arm64" ? "staged" : "fusion";
    return undefined;
}
export function sampledEqualityEnabled(speedBuild, native = false) {
    const setting = process.env["AS_SIMD_CROSS_WIDTH_EQUALITY"];
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    const arm = target === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago");
    const x64Wago = native && target === "x64" && engine === "wago";
    return setting === "1" || setting === undefined && speedBuild && (arm || x64Wago);
}
export function laneEqualityMode(speedBuild) {
    const setting = process.env["AS_SIMD_LANE_EQUALITY"];
    const engine = process.env["AS_SIMD_ENGINE"];
    const target = simdTarget();
    const tuned = speedBuild && (target === "arm64" || target === "x64") &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
    return setting === "1" ? "all" : setting === undefined && tuned ? "halfwords" : undefined;
}
export function maskedRecordSchedule(speedBuild) {
    const engine = process.env["AS_SIMD_ENGINE"];
    const tuned = speedBuild && simdTarget() === "arm64" &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
    const mode = process.env["AS_SIMD_WORD_MASKED_RECORDS"] ?? (tuned ? "factor" : "");
    return mode === "scratch" || mode === "unfactored" || mode === "factor" ? mode : undefined;
}
export function packedArithmeticSchedule() {
    const explicitAdd = process.env["AS_SIMD_WORD_ADD32"];
    const explicitRotate = process.env["AS_SIMD_WORD_ROTATE32"];
    if (process.env["AS_SIMD_WORD_ARITHMETIC"] !== "1")
        return { add32: explicitAdd, rotate32: explicitRotate };
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    const armJSC = target === "arm64" && engine === "jsc";
    const carry = engine === "wago" || armJSC;
    return {
        add32: explicitAdd ?? (carry ? "carry" : "lanes"),
        rotate32: explicitRotate ?? (target === "x64" || armJSC ? "scalar" : undefined),
    };
}
export function wagoPluginEnabled(name) {
    return (process.env["WAGO_PLUGINS"] ?? "")
        .toLowerCase()
        .split(/[\s,;]+/)
        .includes(name);
}
export function wideIntrinsicsEnabled() {
    return wagoPluginEnabled("wide");
}
