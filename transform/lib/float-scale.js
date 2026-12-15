export const floatSignFlip = {
    keep: "flip", flip: "keep", clear: "set", set: "clear",
};
export const unscaled = { shift: 0, sign: "keep", steps: 0 };
export function appendExponentScale(input, type, factor, divide) {
    const magnitude = Math.abs(type === "f32" ? Math.fround(factor) : factor);
    const power = Math.log2(magnitude);
    if (!Number.isInteger(power) || 2 ** power !== magnitude)
        return;
    const shift = input.shift + (divide ? -power : power);
    const limit = type === "f32" ? 63 : 511;
    if (Math.abs(shift) > limit)
        return;
    return { shift, sign: factor < 0 ? floatSignFlip[input.sign] : input.sign, steps: input.steps + 1 };
}
