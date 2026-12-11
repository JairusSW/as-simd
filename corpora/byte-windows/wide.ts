@inline function combine(kind: i32, a: v128, b: v128): v128 {
  if (kind == 0) return i8x16.min_u(a, b);
  if (kind == 1) return i8x16.max_u(a, b);
  return i16x8.max_s(a, b);
}

@inline function shift(a: v128, b: v128, by: i32): v128 {
  if (by == 1) return i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
  if (by == 2) return i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17);
  if (by == 3) return i8x16.shuffle(a, b, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18);
  if (by == 4) return i8x16.shuffle(a, b, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19);
  if (by == 5) return i8x16.shuffle(a, b, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20);
  if (by == 6) return i8x16.shuffle(a, b, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21);
  return a;
}

@inline function tap(kind: i32, src: usize): v128 {
  if (kind == 0) return i8x16.min_u(
    i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)),
      i8x16.min_u(v128.load(src, 2), v128.load(src, 3))),
    v128.load(src, 4),
  );
  if (kind == 1) return i8x16.max_u(
    i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)),
      i8x16.max_u(v128.load(src, 2), v128.load(src, 3))),
    i8x16.max_u(i8x16.max_u(v128.load(src, 4), v128.load(src, 5)), v128.load(src, 6)),
  );
  return i16x8.max_s(
    i16x8.max_s(i16x8.max_s(v128.load(src), v128.load(src, 2)),
      i16x8.max_s(v128.load(src, 4), v128.load(src, 6))),
    i16x8.max_s(i16x8.max_s(v128.load(src, 8), v128.load(src, 10)), v128.load(src, 12)),
  );
}

@inline function pair(kind: i32, src: usize, lanes: usize): v128 {
  return combine(kind, v128.load(src), v128.load(src + lanes));
}

@inline function runHand(dst: usize, src: usize, blocks: u32, kind: i32): void {
  const lane: usize = kind == 2 ? 2 : 1;
  const taps = kind == 0 ? 5 : 7;
  const span = u64(blocks) << 4;
  const end = (u64(memory.size()) << 16);
  const readEnd = u64(src) + span + u64(taps - 1) * lane;
  if (!ASC_FEATURE_THREADS && blocks >= 8 && readEnd <= end &&
      u64(dst) + span <= end && (dst <= src || readEnd <= u64(dst))) {
    const innerShift = kind == 0 ? 1 : i32(lane << 1);
    const outerShift = kind == 0 ? 2 : i32(lane * 3);
    const a = pair(kind, src, lane);
    let b = pair(kind, src + 16, lane);
    let left = combine(kind, a, shift(a, b, innerShift));
    while (blocks > 2) {
      const c = pair(kind, src + 32, lane);
      const right = combine(kind, b, shift(b, c, innerShift));
      v128.store(dst, combine(kind, left, shift(left, right, outerShift)));
      left = right;
      b = c;
      src += 16;
      dst += 16;
      blocks--;
    }
  }
  while (blocks--) {
    v128.store(dst, tap(kind, src));
    src += 16;
    dst += 16;
  }
}

export function minimum5(dst: usize, src: usize, blocks: u32): void {
  if (HAND) {
    runHand(dst, src, blocks, 0);
    return;
  }
  while (blocks--) {
    v128.store(dst, i8x16.min_u(
      i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)),
      i8x16.min_u(v128.load(src, 3), v128.load(src, 4)),
    ));
    dst += 16;
    src += 16;
  }
}

export function maximum7(dst: usize, src: usize, blocks: u32): void {
  if (HAND) {
    runHand(dst, src, blocks, 1);
    return;
  }
  while (blocks--) {
    v128.store(dst, i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), i8x16.max_u(v128.load(src, 2), v128.load(src, 3))),
      i8x16.max_u(i8x16.max_u(v128.load(src, 4), v128.load(src, 5)), v128.load(src, 6)),
    ));
    dst += 16;
    src += 16;
  }
}

export function signedMaximum7(dst: usize, src: usize, blocks: u32): void {
  if (HAND) {
    runHand(dst, src, blocks, 2);
    return;
  }
  while (blocks--) {
    v128.store(dst, i16x8.max_s(
      i16x8.max_s(i16x8.max_s(v128.load(src), v128.load(src, 2)), i16x8.max_s(v128.load(src, 4), v128.load(src, 6))),
      i16x8.max_s(i16x8.max_s(v128.load(src, 8), v128.load(src, 10)), v128.load(src, 12)),
    ));
    dst += 16;
    src += 16;
  }
}
