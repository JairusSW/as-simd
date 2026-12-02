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
  let members = set.map((on, i) => on && (i & mask) === i);
  let size = members.filter(Boolean).length;
  if (!size || !mask) return constant(set[0] ? 255 : 0);
  if (size === 1) return m.i8x16.eq(input(), constant(members.indexOf(true)));
  const rangeStart = (values: boolean[], count: number): number => {
    const first = values.findIndex((on, i) => on && !values[(i - 1) & 255]);
    if (first < 0) return -1;
    for (let i = 1; i < count; i++) if (!values[(first + i) & 255]) return -1;
    return first;
  };
  let start = rangeStart(members, size);
  if (start < 0 && mask !== 255) {
    mask = 255;
    members = set;
    size = members.filter(Boolean).length;
    start = rangeStart(members, size);
  }
  if (start < 0) return 0;
  const bias = (128 - start) & 255;
  const shifted = bias ? m.i8x16.add(input(), constant(bias)) : input();
  return m.i8x16.lt_s(shifted, constant(size - 128));
}

/** Separate pairs of accepted bytes differing by one bit from the remaining
 * members. Each side must be representable by a single masked range. */
export function classifyFoldedRanges(
  m: b.Module,
  set: boolean[],
  get: () => number,
): number {
  for (let bit = 128; bit; bit >>>= 1) {
    const paired = set.map((on, i) => on && set[i ^ bit]);
    const rest = set.map((on, i) => on && !paired[i]);
    if (!paired.some(Boolean) || !rest.some(Boolean)) continue;
    const first = classifyByteRange(m, paired, get);
    if (!first) continue;
    const second = classifyByteRange(m, rest, get);
    if (second) return m.v128.or(first, second);
  }
  return 0;
}
