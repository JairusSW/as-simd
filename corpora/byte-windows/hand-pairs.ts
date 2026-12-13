@inline function combine(kind: i32, a: v128, b: v128): v128 {
  if (kind == 0) return i8x16.max_u(a, b);
  if (kind == 1) return i8x16.min_u(a, b);
  return v128.xor(a, b);
}
@inline function first(a: v128, b: v128): v128 {
  return i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
}
@inline function adjacentPair(src: usize, kind: i32): v128 {
  return combine(kind, v128.load(src), v128.load(src, 1));
}

@inline function pairStore(dst: usize, value: v128, next: v128, kind: i32): void {
  v128.store(dst, combine(kind, value, first(value, next)));
}

@inline function pairGroup(dst: usize, src: usize, previous: v128, kind: i32): v128 {
  const a = adjacentPair(src + 16, kind);
  const b = adjacentPair(src + 32, kind);
  const c = adjacentPair(src + 48, kind);
  const d = adjacentPair(src + 64, kind);
  pairStore(dst, previous, a, kind);
  pairStore(dst + 16, a, b, kind);
  pairStore(dst + 32, b, c, kind);
  pairStore(dst + 48, c, d, kind);
  return d;
}

@inline function run(dst: usize, src: usize, blocks: u32, kind: i32): void {
  if (kind != 2 && blocks >= 8 && !ASC_FEATURE_THREADS) {
    const len = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    const readEnd = u64(src) + len + 2;
    const precedes = STRATEGY == 7 ? u64(dst) + 1 <= u64(src) : dst <= src;
    if (readEnd <= limit && u64(dst) + len <= limit && (precedes || readEnd <= u64(dst))) {
      if (STRATEGY == 7) {
        while (blocks > 15) {
          // Each store contributes 15 final bytes. The tail overwrites
          // the last provisional byte.
          for (let offset: usize = 0; offset < 240; offset += 15) {
            const pair = adjacentPair(src + offset, kind);
            pairStore(dst + offset, pair, pair, kind);
          }
          dst += 240; src += 240; blocks -= 15;
        }
      } else if (STRATEGY == 8) {
        let previous = adjacentPair(src, kind);
        const last = (blocks - 5) * 16;
        let position: usize = 0;
        do {
          const a = adjacentPair(src + position + 16, kind);
          pairStore(dst + position, previous, a, kind);
          const b = adjacentPair(src + position + 32, kind);
          pairStore(dst + position + 16, a, b, kind);
          const c = adjacentPair(src + position + 48, kind);
          pairStore(dst + position + 32, b, c, kind);
          previous = adjacentPair(src + position + 64, kind);
          pairStore(dst + position + 48, c, previous, kind);
          position += 64;
        } while (position <= last);
        dst += position; src += position; blocks -= u32(position >> 4);
      } else {
        const group: u32 = STRATEGY == 6 ? 8 : 4;
        let pair = adjacentPair(src, kind);
        while (blocks > group) {
          pair = pairGroup(dst, src, pair, kind);
          if (STRATEGY == 6) pair = pairGroup(dst + 64, src + 64, pair, kind);
          dst += group * 16; src += group * 16; blocks -= group;
        }
      }
    }
  }
  while (blocks--) {
    v128.store(dst, combine(kind, combine(kind, v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16; src += 16;
  }
}

export function maximum(dst: usize, src: usize, blocks: u32): void { run(dst, src, blocks, 0); }
export function minimum(dst: usize, src: usize, blocks: u32): void { run(dst, src, blocks, 1); }
export function parity(dst: usize, src: usize, blocks: u32): void { run(dst, src, blocks, 2); }
