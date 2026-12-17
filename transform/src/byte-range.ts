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

/** A translated masked equality with up to maxExtra explicit exceptions. */
export function rotatedByteSet(members: readonly number[], maxExtra = 1):
  { base: number; fixed: number; extras: number[] } | undefined {
  const count = members.length;
  const bits = Math.floor(Math.log2(count));
  const size = 2 ** bits;
  if (size < 4 || size > 16 || count - size > maxExtra) return;
  const omitted: number[] = [];
  function search(start: number, left: number): { base: number; fixed: number; extras: number[] } | undefined {
    if (left) {
      for (let i = start; i <= count - left; ++i) {
        omitted.push(i);
        const match = search(i + 1, left - 1);
        if (match) return match;
        omitted.pop();
      }
      return;
    }
    const core = omitted.length ? members.filter((_, i) => !omitted.includes(i)) : members;
    for (const base of core) {
      let varying = core.reduce((mask, byte) => mask | ((byte - base) & 255), 0);
      const fixed = 255 ^ varying;
      for (let i = 0; i < bits; i++) varying &= varying - 1;
      // Distinct bytes occupy exactly 2^bits positions. Fewer varying
      // bits cannot hold all of them; any additional bit leaves holes.
      if (varying !== 0) continue;
      return { base, fixed, extras: omitted.map(i => members[i]) };
    }
    return undefined;
  }
  return search(0, count - size);
}

/** After a wrapping translation, every combination of the changing bits
 * is accepted by one masked equality. */
export function classifyRotatedByteSet(
  m: b.Module,
  members: readonly number[],
  get: () => number,
): number {
  const pattern = rotatedByteSet(members);
  if (!pattern) return 0;
  const { base, fixed, extras: [extra] } = pattern;
  const constant = (n: number) => m.v128.const(Array(16).fill(n & 255));
  const input = base ? m.i8x16.sub(get(), constant(base)) : get();
  const test = m.i8x16.eq(m.v128.and(input, constant(fixed)), constant(0));
  return extra === undefined ? test : m.v128.or(test, m.i8x16.eq(get(), constant(extra)));
}
