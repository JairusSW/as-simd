import b from "assemblyscript/binaryen";

/** Synthesize a comparison from a complete byte truth table. Dropping an input
 * bit is valid only when flipping it preserves membership for every byte. */
export function classifyByteRange(
  m: b.Module,
  set: boolean[],
  get: () => number,
): number {
  let mask = 255;
  for (let bit = 1; bit <= 128; bit <<= 1) {
    if (set.every((on, i) => on === set[i ^ bit])) mask ^= bit;
  }
  const constant = (n: number) => m.v128.const(Array(16).fill(n & 255));
  const input = () =>
    mask === 255 ? get() : m.v128.and(get(), constant(mask));
  const members = set.map((on, i) => on && (i & mask) === i);
  const size = members.filter(Boolean).length;
  if (!size || !mask) return constant(set[0] ? 255 : 0);
  if (size === 1) return m.i8x16.eq(input(), constant(members.indexOf(true)));
  const start = members.findIndex((on, i) => on && !members[(i - 1) & 255]);
  if (
    start < 0 ||
    !Array.from({ length: size }, (_, i) => members[(start + i) & 255]).every(
      Boolean,
    )
  )
    return 0;
  const bias = (128 - start) & 255;
  const shifted = bias ? m.i8x16.add(input(), constant(bias)) : input();
  return m.i8x16.lt_s(shifted, constant(size - 128));
}
