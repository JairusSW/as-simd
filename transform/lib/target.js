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
