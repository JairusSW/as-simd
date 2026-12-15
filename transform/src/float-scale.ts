export type FloatPrecision = "f32" | "f64";
export type FloatSign = "keep" | "flip" | "clear" | "set";
export type ExponentScale = { shift: number; sign: FloatSign; steps: number };

export const floatSignFlip: Record<FloatSign, FloatSign> = {
  keep: "flip", flip: "keep", clear: "set", set: "clear",
};

export const unscaled: ExponentScale = { shift: 0, sign: "keep", steps: 0 };

export function exactBinaryExponent(magnitude: number): number | undefined {
  const power = Math.log2(magnitude);
  return Number.isInteger(power) && 2 ** power === magnitude ? power : undefined;
}

/** The middle half of the biased exponent range stays normal under these shifts. */
export function appendExponentScale(
  input: ExponentScale, type: FloatPrecision, factor: number, divide: boolean,
): ExponentScale | undefined {
  const magnitude = Math.abs(type === "f32" ? Math.fround(factor) : factor);
  const power = exactBinaryExponent(magnitude);
  if (power === undefined) return;
  const shift = input.shift + (divide ? -power : power);
  const limit = type === "f32" ? 63 : 511;
  // Recursive matching proves the same bounds for every earlier operation.
  // In particular, a large gain followed by attenuation cannot hide overflow.
  if (Math.abs(shift) > limit) return;
  return { shift, sign: factor < 0 ? floatSignFlip[input.sign] : input.sign, steps: input.steps + 1 };
}
