export const floatSignFlip = {
    keep: "flip", flip: "keep", clear: "set", set: "clear",
};
export const unscaled = { shift: 0, sign: "keep", steps: 0 };
export function exactBinaryExponent(magnitude) {
    const power = Math.log2(magnitude);
    return Number.isInteger(power) && 2 ** power === magnitude ? power : undefined;
}
export function appendExponentScale(input, type, factor, divide) {
    const magnitude = Math.abs(type === "f32" ? Math.fround(factor) : factor);
    const power = exactBinaryExponent(magnitude);
    if (power === undefined)
        return;
    const shift = input.shift + (divide ? -power : power);
    const limit = type === "f32" ? 63 : 511;
    if (Math.abs(shift) > limit)
        return;
    return { shift, sign: factor < 0 ? floatSignFlip[input.sign] : input.sign, steps: input.steps + 1 };
}
