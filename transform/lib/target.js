export function simdTarget() {
    const target = process.env["AS_SIMD_TARGET"];
    return target === "native" ? process.arch : target;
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
export function sampledEqualityEnabled(speedBuild) {
    const setting = process.env["AS_SIMD_CROSS_WIDTH_EQUALITY"];
    const engine = process.env["AS_SIMD_ENGINE"];
    return setting === "1" || setting === undefined && speedBuild && simdTarget() === "arm64" &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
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
