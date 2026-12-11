@inline function combine(kind: i32, a: v128, b: v128): v128 {
  if (kind == 0) return i8x16.max_u(a, b);
  if (kind == 1) return i8x16.min_u(a, b);
  return v128.xor(a, b);
}
@inline function first(a: v128, b: v128): v128 {
  return i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
}
@inline function second(a: v128, b: v128): v128 {
  return i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17);
}
@inline function plain(dst: usize, src: usize, kind: i32): void {
  v128.store(dst, combine(kind, combine(kind, v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
}
@inline function overlapStore(dst: usize, src: usize, offset: usize, kind: i32): void {
  const value = v128.load(src + offset);
  const shift = STRATEGY == 4 ? i8x16.splat(0) : value;
  v128.store(dst + offset, combine(kind, combine(kind, value, first(value, shift)), second(value, shift)));
}
@inline function run(dst: usize, src: usize, blocks: u32, kind: i32): void {
  if (blocks >= 8 && !ASC_FEATURE_THREADS) {
    const len = u64(blocks) << 4;
    const end = (u64(memory.size()) << 16);
    const readEnd = u64(src) + len + 2;
    const precedes = STRATEGY >= 3 ? u64(dst) + 2 <= u64(src) : dst <= src;
    if (readEnd <= end && u64(dst) + len <= end && (precedes || readEnd <= u64(dst))) {
      let a = v128.load(src);
      if (STRATEGY >= 3) {
        while (blocks > 7) {
          // Each 16-byte store contributes 14 final bytes. The next store
          // overwrites the last two, including at the join with the tail.
          overlapStore(dst, src, 0, kind);
          overlapStore(dst, src, 14, kind);
          overlapStore(dst, src, 28, kind);
          overlapStore(dst, src, 42, kind);
          overlapStore(dst, src, 56, kind);
          overlapStore(dst, src, 70, kind);
          overlapStore(dst, src, 84, kind);
          overlapStore(dst, src, 98, kind);
          dst += 112; src += 112; blocks -= 7;
        }
      } else if (STRATEGY == 1) {
        let pair = combine(kind, a, v128.load(src, 1));
        while (blocks > 1) {
          const b = v128.load(src, 16);
          const next = combine(kind, b, v128.load(src, 17));
          v128.store(dst, combine(kind, a, first(pair, next)));
          a = b; pair = next;
          dst += 16; src += 16; blocks--;
        }
      } else if (STRATEGY == 2) {
        while (blocks > 2) {
          const b = v128.load(src, 16);
          const c = v128.load(src, 32);
          v128.store(dst, combine(kind, combine(kind, a, first(a, b)), second(a, b)));
          v128.store(dst, combine(kind, combine(kind, b, first(b, c)), second(b, c)), 16);
          a = c; dst += 32; src += 32; blocks -= 2;
        }
      } else {
        while (blocks > 1) {
          const b = v128.load(src, 16);
          v128.store(dst, combine(kind, combine(kind, a, first(a, b)), second(a, b)));
          a = b; dst += 16; src += 16; blocks--;
        }
      }
    }
  }
  while (blocks--) {
    plain(dst, src, kind);
    dst += 16; src += 16;
  }
}

export function maximum(dst: usize, src: usize, blocks: u32): void { run(dst, src, blocks, 0); }
export function minimum(dst: usize, src: usize, blocks: u32): void { run(dst, src, blocks, 1); }
export function parity(dst: usize, src: usize, blocks: u32): void { run(dst, src, blocks, 2); }
