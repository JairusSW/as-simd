import b from "assemblyscript/binaryen";

/** Synthesize a comparison from a complete byte truth table. Dropping an input
 * bit is valid only when flipping it preserves membership for every byte. */
export function classifyByteRange(
  m: b.Module,
  set: boolean[],
  get: () => number,
  nativeUnsigned = false,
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
  if (nativeUnsigned) {
    if (start === 0) return m.i8x16.lt_u(input(), constant(size));
    if (start + size === 256) return m.i8x16.ge_u(input(), constant(start));
  }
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

/** After a wrapping translation, a set containing every combination of
 * its changing bits is one masked equality. Allow one additional byte
 * outside that set, such as the quote in a JSON event predicate. */
export function classifyRotatedByteSet(
  m: b.Module,
  members: readonly number[],
  get: () => number,
): number {
  const count = members.length;
  const extra = (count & (count - 1)) !== 0;
  const size = count - Number(extra);
  if (size < 4 || size > 16 || (size & (size - 1)) !== 0) return 0;
  const bits = Math.log2(size);
  const constant = (n: number) => m.v128.const(Array(16).fill(n & 255));
  for (let skip = extra ? 0 : -1; skip < (extra ? count : 0); skip++) {
    const core = extra ? members.filter((_, i) => i !== skip) : members;
    for (const base of core) {
      let varying = core.reduce((mask, byte) => mask | ((byte - base) & 255), 0);
      const fixed = 255 ^ varying;
      for (let i = 0; i < bits; i++) varying &= varying - 1;
      // Distinct bytes occupy exactly 2^bits positions. Fewer varying
      // bits cannot hold all of them; any additional bit leaves holes.
      if (varying !== 0) continue;
      const input = base ? m.i8x16.sub(get(), constant(base)) : get();
      const test = m.i8x16.eq(m.v128.and(input, constant(fixed)), constant(0));
      return extra ? m.v128.or(test, m.i8x16.eq(get(), constant(members[skip]))) : test;
    }
  }
  return 0;
}
