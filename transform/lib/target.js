export function simdTarget() {
    const target = process.env["AS_SIMD_TARGET"];
    return target === "native" ? process.arch : target;
}
