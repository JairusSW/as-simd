// Probe eight UTF-16 code units before narrowing pairs of vectors.
@inline
export function entryOffset(ptr: usize): usize {
  const lanes = v128.load(ptr);
  const matches = v128.or(i16x8.eq(lanes, i16x8.splat(34)),
    v128.or(i16x8.eq(lanes, i16x8.splat(92)), i16x8.lt_u(lanes, i16x8.splat(32))));
  const mask = i16x8.bitmask(matches);
  return usize(ctz(mask | 0x100)) << 1;
}
