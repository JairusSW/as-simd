@inline function first(x: v128, y: v128, kind: i32): v128 {
  if (kind == 0) return i8x16.add_sat_u(x, i8x16.splat(24));
  if (kind == 1) return i16x8.add_sat_s(x, y);
  return f32x4.mul(x, f32x4.splat(0.75));
}

@inline function second(x: v128, y: v128, kind: i32): v128 {
  if (kind == 0) return i8x16.gt_u(x, i8x16.splat(95));
  if (kind == 1) return i16x8.sub(x, y);
  return v128.xor(x, i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE));
}

@inline function disjoint(a: usize, b: usize, bytes: u64): bool {
  return u64(a) + bytes <= u64(b) || u64(b) + bytes <= u64(a);
}

@inline function safe(left: usize, right: usize, a: usize, b: usize, blocks: u32, kind: i32): bool {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(left) + bytes <= limit && u64(right) + bytes <= limit &&
    u64(a) + bytes <= limit && disjoint(left, right, bytes) &&
    disjoint(left, a, bytes) && disjoint(right, a, bytes) &&
    (kind != 1 || (u64(b) + bytes <= limit && disjoint(left, b, bytes) && disjoint(right, b, bytes)));
}

@inline function step(left: usize, right: usize, a: usize, b: usize, offset: usize, kind: i32): void {
  const x = v128.load(a + offset);
  const y = kind == 1 ? v128.load(b + offset) : x;
  v128.store(left + offset, first(x, y, kind));
  if (HAND == 3 && kind == 2) {
    const lo = load<u64>(a + offset);
    const hi = load<u64>(a + offset, 8);
    store<u64>(right + offset, lo ^ 0x8000000000000000);
    store<u64>(right + offset, hi ^ 0x8000000000000000, 8);
  } else {
    v128.store(right + offset, second(x, y, kind));
  }
}

@inline function handwritten(left: usize, right: usize, a: usize, b: usize, blocks: u32, kind: i32): void {
  let i: u32 = 0;
  if (HAND == 2 || HAND == 3) {
    for (; blocks - i >= 4; i += 4) {
      const offset = usize(i) << 4;
      step(left, right, a, b, offset, kind);
      step(left, right, a, b, offset + 16, kind);
      step(left, right, a, b, offset + 32, kind);
      step(left, right, a, b, offset + 48, kind);
    }
  }
  for (; i < blocks; ++i) step(left, right, a, b, usize(i) << 4, kind);
}

export function exposureAndHighlights(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND != 0 && blocks >= 4 && safe(left, right, a, b, blocks, 0)) {
    handwritten(left, right, a, b, blocks, 0);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(left + offset, i8x16.add_sat_u(v128.load(a + offset), i8x16.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(right + offset, i8x16.gt_u(v128.load(a + offset), i8x16.splat(95)));
  }
}

export function mixAndResidual(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND != 0 && blocks >= 4 && safe(left, right, a, b, blocks, 1)) {
    handwritten(left, right, a, b, blocks, 1);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(left + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(right + offset, i16x8.sub(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function gainAndConjugate(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND != 0 && blocks >= 4 && safe(left, right, a, b, blocks, 2)) {
    handwritten(left, right, a, b, blocks, 2);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(left + offset, f32x4.mul(v128.load(a + offset), f32x4.splat(0.75)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(right + offset, v128.xor(v128.load(a + offset), i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE)));
  }
}
