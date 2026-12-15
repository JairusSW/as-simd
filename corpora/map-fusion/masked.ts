@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= b || u64(b) + span <= a;
}

@inline function fits(dst: usize, a: usize, b: usize, blocks: u32, firstAlias: bool = false): bool {
  const span = u64(blocks) << 4;
  const memoryEnd = u64(memory.size()) << 16;
  return u64(dst) + span <= memoryEnd && u64(a) + span <= memoryEnd &&
    u64(b) + span <= memoryEnd && (firstAlias || disjoint(dst, a, span)) && disjoint(dst, b, span);
}

export function maskedLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (isDefined(HANDWRITTEN) && HANDWRITTEN == 3 && dst == a && fits(dst, a, b, blocks, true)) {
    while (blocks--) {
      const back = v128.load(b);
      const luma = i8x16.avgr_u(v128.load(dst), back);
      const adjusted = i8x16.add_sat_u(luma, i8x16.splat(24));
      v128.store(dst, v128.bitselect(adjusted, back, i8x16.gt_u(luma, i8x16.splat(121))));
      dst += 16;
      b += 16;
    }
    return;
  }
  if (isDefined(HANDWRITTEN) && (HANDWRITTEN == 2 || HANDWRITTEN && fits(dst, a, b, blocks))) {
    while (blocks--) {
      const front = v128.load(a);
      const back = v128.load(b);
      const adjusted = i8x16.add_sat_u(i8x16.avgr_u(front, back), i8x16.splat(24));
      v128.store(dst, v128.bitselect(adjusted, back, i8x16.gt_u(front, i8x16.splat(121))));
      dst += 16;
      a += 16;
      b += 16;
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const luma = v128.load(dst + offset);
    const adjusted = i8x16.add_sat_u(luma, i8x16.splat(24));
    const mask = i8x16.gt_u(v128.load(a + offset), i8x16.splat(121));
    v128.store(dst + offset, v128.bitselect(adjusted, v128.load(b + offset), mask));
  }
}

export function maskedPcm(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (isDefined(HANDWRITTEN) && HANDWRITTEN == 3 && dst == a && fits(dst, a, b, blocks, true)) {
    while (blocks--) {
      const back = v128.load(b);
      const mixed = i16x8.add_sat_s(v128.load(dst), back);
      const limited = i16x8.min_s(mixed, i16x8.splat(11000));
      v128.store(dst, v128.bitselect(limited, mixed, i16x8.gt_s(back, i16x8.splat(0))));
      dst += 16;
      b += 16;
    }
    return;
  }
  if (isDefined(HANDWRITTEN) && (HANDWRITTEN == 2 || HANDWRITTEN && fits(dst, a, b, blocks))) {
    while (blocks--) {
      const front = v128.load(a);
      const back = v128.load(b);
      const limited = i16x8.min_s(i16x8.add_sat_s(front, back), i16x8.splat(11000));
      v128.store(dst, v128.bitselect(limited, front, i16x8.gt_s(back, i16x8.splat(0))));
      dst += 16;
      a += 16;
      b += 16;
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const mixed = v128.load(dst + offset);
    const limited = i16x8.min_s(mixed, i16x8.splat(11000));
    const mask = i16x8.gt_s(v128.load(b + offset), i16x8.splat(0));
    v128.store(dst + offset, v128.bitselect(limited, v128.load(a + offset), mask));
  }
}
